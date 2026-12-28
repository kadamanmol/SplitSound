#pragma once
#include <CoreAudio/CoreAudio.h>
#include <AudioUnit/AudioUnit.h>
typedef struct SSCore SSCore;
OSStatus SSCreate(AudioObjectID input, SSCore **result);
OSStatus SSBegin(SSCore *core, AudioObjectID output);
// 1 means more input is needed. 0 commits the candidate. Other values are errors.
OSStatus SSCommitIfReady(SSCore *core, AudioObjectID output, float gain);
OSStatus SSCancel(SSCore *core);
OSStatus SSReap(SSCore *core);
unsigned SSQueued(SSCore *core);
unsigned SSInputBlock(SSCore *core);
unsigned SSOutputBlock(SSCore *core);
int SSFault(SSCore *core);
void SSGain(SSCore *core, float gain);
OSStatus SSSuspend(SSCore *core);
OSStatus SSDestroy(SSCore *core);
unsigned SSDrops(SSCore *core);
unsigned SSFrames(SSCore *core);
unsigned SSRendered(SSCore *core);
