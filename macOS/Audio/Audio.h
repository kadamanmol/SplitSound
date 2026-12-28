#pragma once
#include <CoreAudio/CoreAudio.h>
#include <AudioUnit/AudioUnit.h>
typedef struct SSCore SSCore;
OSStatus SSCreate(AudioObjectID input, SSCore **result);
OSStatus SSConnect(SSCore *core, AudioObjectID output, float gain);
void SSGain(SSCore *core, float gain);
OSStatus SSSuspend(SSCore *core);
OSStatus SSDestroy(SSCore *core);
unsigned SSDrops(SSCore *core);
unsigned SSFrames(SSCore *core);
unsigned SSRendered(SSCore *core);
