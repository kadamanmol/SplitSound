#include "Audio.h"
#include <stdatomic.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

// Each render endpoint owns a permanent SPSC queue. The producer never reads
// control-thread pointers or touches a deallocated endpoint during a switch.
// Keep the original admission budget. The second half holds arrivals
// between crossing the priming threshold and the next render callback.
enum { Budget=32768, N=2*Budget, K=32, P=512 };
typedef struct {
    float frames[N][2];
    _Atomic unsigned w, r, drops, rendered;
    _Atomic float gain;
    _Atomic int enabled, fault;
    _Atomic unsigned inputBlock, outputBlock, queued;
    AudioUnit unit;
    int started, initialized, primed;
    unsigned floorFrames, minimum, target, stable;
    unsigned reserve, recoveryStep, recoveryLimit, decayFrames, lastGap;
    int recovering;
    double step, phase, drift;
    float current, weights[P][K];
} Sink;
struct SSCore {
    AudioObjectID device;
    AudioDeviceIOProcID proc;
    double rate;
    int active, pending, running;
    _Atomic unsigned captured;
    Sink sinks[2];
};

static OSStatus inputProc(AudioObjectID dev, const AudioTimeStamp *now,
    const AudioBufferList *input, const AudioTimeStamp *inputTime,
    AudioBufferList *output, const AudioTimeStamp *outputTime, void *context) {
    SSCore *c=context;
    if (!input || !input->mNumberBuffers) return noErr;
    const AudioBuffer *buf=input->mBuffers;
    const int packed=input->mNumberBuffers==1 && buf[0].mNumberChannels==2;
    const int planar=input->mNumberBuffers==2 && buf[0].mNumberChannels==1 &&
        buf[1].mNumberChannels==1 && buf[0].mDataByteSize==buf[1].mDataByteSize;
    if ((!packed && !planar) || !buf[0].mData) return noErr;
    const float *l=buf[0].mData, *right=packed ? l+1 : (const float *)buf[1].mData;
    if (!right) return noErr;
    unsigned stride=packed ? 2 : 1, count=buf[0].mDataByteSize/(stride*sizeof(float));
    atomic_fetch_add_explicit(&c->captured,count,memory_order_relaxed);
    for (int k=0;k<2;k++) {
        Sink *s=&c->sinks[k];
        if (!atomic_load(&s->enabled)) continue;
        if (!count) continue;
        if (count>Budget/2) { atomic_store(&s->fault,1); continue; }
        if (count>atomic_load(&s->inputBlock)) atomic_store(&s->inputBlock,count);
        unsigned w=atomic_load_explicit(&s->w,memory_order_relaxed);
        unsigned r=atomic_load_explicit(&s->r,memory_order_acquire);
        if (count>N-(w-r)) { atomic_fetch_add(&s->drops,1); continue; }
        for (unsigned i=0;i<count;i++) {
            float *f=s->frames[(w+i)&(N-1)];
            f[0]=l[i*stride]; f[1]=right[i*stride];
        }
        atomic_store_explicit(&s->w,w+count,memory_order_release);
    }
    return noErr;
}

// Build a Blackman-windowed sinc table off the real-time path.
static void coefficients(Sink *s) {
    double cutoff=0.94/fmax(1.0,s->step);
    for (int p=0;p<P;p++) {
        double sum=0;
        for (int j=0;j<K;j++) {
            double x=j-(K/2-1)-(double)p/P;
            double a=2*M_PI*j/(K-1);
            double sinc=fabs(x)<1e-10 ? cutoff : sin(M_PI*cutoff*x)/(M_PI*x);
            sum+=(s->weights[p][j]=(float)(sinc*(0.42-0.5*cos(a)+0.08*cos(2*a))));
        }
        for (int j=0;j<K;j++) s->weights[p][j]/=(float)sum;
    }
}
static OSStatus render(void *context, AudioUnitRenderActionFlags *flags,
    const AudioTimeStamp *time, UInt32 bus, UInt32 count, AudioBufferList *out) {
    Sink *s=context;
    if (!out || out->mNumberBuffers!=1 || !out->mBuffers[0].mData ||
        out->mBuffers[0].mDataByteSize/8<count) return -50;
    float *d=out->mBuffers[0].mData;
    memset(d,0,count*8);
    if (!count || !atomic_load(&s->enabled)) return noErr;
    if (count>Budget) { atomic_store(&s->fault,1); return noErr; }
    if (count>atomic_load(&s->outputBlock)) atomic_store(&s->outputBlock,count);
    unsigned r=atomic_load_explicit(&s->r,memory_order_relaxed);
    unsigned w=atomic_load_explicit(&s->w,memory_order_acquire);
    // Allow one complete producer burst plus one resampled output slice
    // and FIR history. Keep room for a last burst while the queue primes.
    unsigned burst=atomic_load(&s->inputBlock);
    unsigned need=(unsigned)ceil(atomic_load(&s->outputBlock)*s->step*1.002)+K;
    if (need>Budget || burst+need>Budget-burst+1) {
        atomic_store(&s->fault,1);
        return noErr;
    }
    if (!burst) return noErr;
    // Leave 5 ms for scheduling jitter, or 20% of a long output slice
    // for independent input/output clocks. Never exceed the working budget.
    unsigned ceiling=Budget-burst+1;
    unsigned margin=(unsigned)fmax(s->reserve,ceil(need*0.20));
    s->minimum=(unsigned)fmin(ceiling,fmax(s->floorFrames,burst+need+margin));
    unsigned recoveryMax=(unsigned)fmin(ceiling,s->minimum+s->recoveryLimit);
    if (s->target<s->minimum) s->target=s->minimum;
    if (s->target>ceiling) s->target=ceiling;
    unsigned goal=s->target;
    atomic_store(&s->queued,w-r);
    if (!s->primed && w-r<goal) {
        // If the producer is still stalled, learn the gap while waiting.
        // Ordinary startup and normal refill must not grow the target.
        if (s->recovering && w-r==s->lastGap)
            s->target=(unsigned)fmin(recoveryMax,goal+ceil(count*s->step));
        s->lastGap=w-r;
        return noErr;
    }
    s->recovering=0;
    if (w-r>goal*3) {
        r=w-goal; s->phase=0; s->current=0;
        atomic_fetch_add(&s->drops,1);
    }
    s->primed=1;
    double error=((double)(w-r)-goal)/goal;
    s->drift+=0.015*(fmax(-.001,fmin(.001,error*.002))-s->drift);
    double step=s->step*(1+s->drift);
    float gain=atomic_load_explicit(&s->gain,memory_order_relaxed);
    UInt32 i=0;
    for (;i<count;i++) {
        if (w-r<K) {
            s->primed=0; s->phase=0; s->current=0; s->stable=0;
            s->recovering=1; s->lastGap=w-r;
            s->target=(unsigned)fmin(recoveryMax,s->target+s->recoveryStep);
            atomic_fetch_add(&s->drops,1);
            break;
        }
        float left=0, right=0;
        const float *kernel=s->weights[(unsigned)(s->phase*P)];
        for (unsigned j=0;j<K;j++) {
            const float *f=s->frames[(r+j)&(N-1)];
            left+=f[0]*kernel[j]; right+=f[1]*kernel[j];
        }
        s->current+=(gain-s->current)*0.012f;
        if (gain==0 && s->current<.00001f) s->current=0;
        d[2*i]=left*s->current; d[2*i+1]=right*s->current;
        s->phase+=step;
        unsigned advance=(unsigned)s->phase;
        r+=advance; s->phase-=advance;
    }
    s->stable+=count;
    if (s->stable>s->decayFrames) {
        if (s->target>s->minimum)
            s->target=(unsigned)fmax(s->minimum,s->target-s->minimum/4);
        s->stable=0;
    }
    if (i==count) atomic_fetch_add_explicit(&s->rendered,count,memory_order_release);
    atomic_store_explicit(&s->r,r,memory_order_release);
    return noErr;
}

// All control calls are serialized. Retain callback storage on any HAL teardown error.
#define TRY(expr) do { OSStatus rc=(expr); if(rc) return rc; } while(0)
static OSStatus closeSink(Sink *s) {
    atomic_store(&s->gain,0);
    atomic_store(&s->enabled,0);
    if (s->started) { TRY(AudioOutputUnitStop(s->unit)); s->started=0; }
    if (s->initialized) { TRY(AudioUnitUninitialize(s->unit)); s->initialized=0; }
    if (s->unit) { TRY(AudioComponentInstanceDispose(s->unit)); s->unit=NULL; }
    return noErr;
}
OSStatus SSSuspend(SSCore *c) {
    c->pending=c->active=-1;
    OSStatus a=closeSink(&c->sinks[0]), b=closeSink(&c->sinks[1]);
    return a ? a : b;
}
OSStatus SSDestroy(SSCore *c) {
    if (!c) return noErr;
    OSStatus sinks=SSSuspend(c);
    if (c->running) { TRY(AudioDeviceStop(c->device,c->proc)); c->running=0; }
    if (c->proc) { TRY(AudioDeviceDestroyIOProcID(c->device,c->proc)); c->proc=NULL; }
    if (!sinks) free(c);
    return sinks;
}
OSStatus SSCreate(AudioObjectID input, SSCore **result) {
    *result=NULL;
    AudioObjectPropertyAddress a={kAudioDevicePropertyStreamFormat,
        kAudioObjectPropertyScopeInput,kAudioObjectPropertyElementMain};
    AudioStreamBasicDescription fmt={0};
    UInt32 size=sizeof(fmt);
    TRY(AudioObjectGetPropertyData(input,&a,0,NULL,&size,&fmt));
    if (fmt.mFormatID!=kAudioFormatLinearPCM || !(fmt.mFormatFlags&kAudioFormatFlagIsFloat)
        || fmt.mChannelsPerFrame!=2 || fmt.mBitsPerChannel!=32 ||
        !(fmt.mSampleRate>=32000 && fmt.mSampleRate<=192000))
        return kAudioUnitErr_FormatNotSupported;
    SSCore *c=calloc(1,sizeof(*c));
    if (!c) return -108;
    *result=c;
    c->device=input; c->rate=fmt.mSampleRate; c->pending=c->active=-1;
    atomic_init(&c->captured,0);
    for (int k=0;k<2;k++) {
        Sink *s=&c->sinks[k];
        atomic_init(&s->w,0); atomic_init(&s->r,0); atomic_init(&s->drops,0);
        atomic_init(&s->inputBlock,0); atomic_init(&s->outputBlock,0);
        atomic_init(&s->queued,0); atomic_init(&s->fault,0);
        atomic_init(&s->gain,0); atomic_init(&s->enabled,0); atomic_init(&s->rendered,0);
    }
    TRY(AudioDeviceCreateIOProcID(input,inputProc,c,&c->proc));
    TRY(AudioDeviceStart(input,c->proc));
    c->running=1;
    return noErr;
}
static OSStatus prepare(Sink *s, AudioObjectID device, double rate) {
    TRY(closeSink(s));
    AudioComponentDescription desc={kAudioUnitType_Output,kAudioUnitSubType_HALOutput,
        kAudioUnitManufacturer_Apple,0,0};
    AudioComponent component=AudioComponentFindNext(NULL,&desc);
    if (!component) return -50;
    TRY(AudioComponentInstanceNew(component,&s->unit));
    TRY(AudioUnitSetProperty(s->unit,kAudioOutputUnitProperty_CurrentDevice,
        kAudioUnitScope_Global,0,&device,sizeof(device)));
    AudioStreamBasicDescription hardware={0};
    UInt32 size=sizeof(hardware);
    TRY(AudioUnitGetProperty(s->unit,kAudioUnitProperty_StreamFormat,
        kAudioUnitScope_Output,0,&hardware,&size));
    if (!(hardware.mSampleRate>=32000 && hardware.mSampleRate<=192000) ||
        hardware.mChannelsPerFrame<2) return kAudioUnitErr_FormatNotSupported;
    s->step=rate/hardware.mSampleRate;
    s->phase=0; s->drift=0; s->primed=0; s->stable=0; s->current=0;
    s->target=s->minimum=s->floorFrames=(unsigned)(rate*.008);
    s->reserve=(unsigned)ceil(rate*.005);
    s->recoveryStep=(unsigned)ceil(rate*.008);
    s->recoveryLimit=(unsigned)(rate*.090);
    s->decayFrames=(unsigned)(hardware.mSampleRate*30);
    s->lastGap=0; s->recovering=0;
    atomic_store(&s->inputBlock,0); atomic_store(&s->outputBlock,0);
    atomic_store(&s->queued,0); atomic_store(&s->fault,0);
    coefficients(s);
    AudioStreamBasicDescription client={
        .mSampleRate=hardware.mSampleRate,.mFormatID=kAudioFormatLinearPCM,
        .mFormatFlags=kAudioFormatFlagsNativeFloatPacked,.mBytesPerPacket=8,
        .mFramesPerPacket=1,.mBytesPerFrame=8,.mChannelsPerFrame=2,.mBitsPerChannel=32
    };
    TRY(AudioUnitSetProperty(s->unit,kAudioUnitProperty_StreamFormat,kAudioUnitScope_Input,
        0,&client,sizeof(client)));
    AURenderCallbackStruct callback={render,s};
    TRY(AudioUnitSetProperty(s->unit,kAudioUnitProperty_SetRenderCallback,
        kAudioUnitScope_Input,0,&callback,sizeof(callback)));
    TRY(AudioUnitInitialize(s->unit));
    s->initialized=1;
    atomic_store(&s->r,atomic_load(&s->w));
    atomic_store(&s->rendered,0);
    atomic_store(&s->enabled,1);
    TRY(AudioOutputUnitStart(s->unit));
    s->started=1;
    return noErr;
}
OSStatus SSCancel(SSCore *c) {
    int pending=c->pending;
    c->pending=-1;
    return pending<0 ? noErr : closeSink(&c->sinks[pending]);
}
OSStatus SSReap(SSCore *c) {
    OSStatus result=noErr;
    for (int k=0;k<2;k++) {
        if (k==c->active || k==c->pending) continue;
        OSStatus status=closeSink(&c->sinks[k]);
        if (status) result=status;
    }
    return result;
}
OSStatus SSBegin(SSCore *c, AudioObjectID output) {
    TRY(SSCancel(c));
    int next=c->active==0 ? 1 : 0;
    c->pending=next;
    // The owner cancels on failure, retaining the previous endpoint.
    return prepare(&c->sinks[next],output,c->rate);
}
OSStatus SSCommitIfReady(SSCore *c, AudioObjectID output, float gain) {
    if (c->pending<0) return -50;
    Sink *s=&c->sinks[c->pending];
    if (atomic_load(&s->fault)) return -20003;
    if (!atomic_load_explicit(&s->rendered,memory_order_acquire)) return 1;
    AudioObjectID actual=0;
    UInt32 size=sizeof(actual);
    TRY(AudioUnitGetProperty(s->unit,kAudioOutputUnitProperty_CurrentDevice,
        kAudioUnitScope_Global,0,&actual,&size));
    if (actual!=output) return -20002;
    if (c->active>=0) atomic_store(&c->sinks[c->active].gain,0);
    c->active=c->pending;
    c->pending=-1;
    atomic_store(&s->gain,gain);
    return noErr;
}
unsigned SSQueued(SSCore *c) {
    return c->active<0 ? 0 : atomic_load(&c->sinks[c->active].queued);
}
unsigned SSInputBlock(SSCore *c) {
    return c->active<0 ? 0 : atomic_load(&c->sinks[c->active].inputBlock);
}
unsigned SSOutputBlock(SSCore *c) {
    return c->active<0 ? 0 : atomic_load(&c->sinks[c->active].outputBlock);
}
int SSFault(SSCore *c) {
    return c->active<0 ? 0 : atomic_load(&c->sinks[c->active].fault);
}
void SSGain(SSCore *c,float gain) {
    if (c && c->active>=0) atomic_store(&c->sinks[c->active].gain,gain);
}
unsigned SSDrops(SSCore *c) {
    return atomic_load(&c->sinks[0].drops)+atomic_load(&c->sinks[1].drops);
}
unsigned SSFrames(SSCore *c) { return atomic_load(&c->captured); }
unsigned SSRendered(SSCore *c) {
    return c->active<0 ? 0 : atomic_load(&c->sinks[c->active].rendered);
}
