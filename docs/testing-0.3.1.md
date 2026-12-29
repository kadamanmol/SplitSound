# SplitSound 0.3.1 testing notes

This is a development build. The Chrome code ran in a cloud simulation using virtual browser APIs. The Mac changes were evaluated using the block timing model. Xcode compilation, actual Chrome permissions, audible playback and Bluetooth behavior still require hardware verification.

## What changed

- During startup the mixer applies the latest volume and mute settings before opening the new output. Reopening the popup shows the pending route and lets you cancel it.
- Failed volume changes no longer become saved suggestions. A live switch uses the lower of the current and remembered destination levels. Muting during the switch preserves that choice.
- Mute and Restore survive a failed read of the service worker's session cache. A device error clears when the last route closes. Capture loss warnings remain separate.
- A stalled reconnect no longer holds up other available outputs. Each suspended route can prepare one candidate at a time.
- The popup ignores suggestions after opt-out even if deletion failed. Settings and the popup use the same named outputs. Settings offers a retry after discovery errors.
- The native queue keeps more room for arrivals before the first render. It adds a scheduling margin, increases buffering after input gaps and gradually returns to the normal target during stable playback.

## Reproduction and results

The comparison uses [0.3.0](https://github.com/kadamanmol/SplitSound/tree/3cb99221769d122e7244ab9208e8fc0997107509) and the same extended [virtual browser tests](../tests/chrome/regression.mjs) for both revisions. Multiple cases cover each failure.

| Check | 0.3.0 | 0.3.1 |
|---|---:|---:|
| Original Chrome checks passed | 84/84 | 84/84 |
| Additional checks passed | 15/62 | 62/62 |
| Mute or zero during startup passed | 0/24 | 24/24 |
| Buffer events in 576 baseline cases | 0 | 0 |
| Extended cases with events among 3,770 supported | 166 | 0 |
| Baseline cases with peak queue over 30 ms | 381 | 405 |

The million-command lifecycle test released 149,496 simulated captures and 409,051 output endpoints exactly once. The 100,000-command regression run also balanced all resources. Both runs used a deterministic sequence of valid commands and expected rejections.

In the [extended matrix](../tests/audio/timing.mjs), 550 of 4,320 combinations exceed the existing capacity limit on both versions. Those cases remain unsupported and are checked separately. The two eight-hour virtual runs used 48 to 48 kHz at 256/256 frames with zero drift and 44.1 to 48 kHz at 512/256 frames with +100 ppm. Neither showed buffer events.

The delay sweep holds back every 300th input block after startup and catches up in order. Each row represents 256 one-minute simulations.

| Delay | 0.3.0 cases with events | 0.3.1 cases with events | Most underruns in any 0.3.1 trial |
|---|---:|---:|---:|
| 0 ms | 0 | 0 | 0 |
| 2 ms | 17 | 0 | 0 |
| 5 ms | 110 | 0 | 0 |
| 10 ms | 166 | 111 | 2 |
| 20 ms | 240 | 232 | 3 |
| 40 ms | 255 | 255 | 6 |
| 80 ms | 256 | 256 | 7 |

### Tradeoffs

The two larger preallocated rings together cost an additional 512 KiB per captured app. The working budget stays unchanged. Long stalls can still cause dropouts before recovery, and extra buffering can delay playback. With both blocks at most 512 frames, 45 of 216 cases exceeded 30 ms of peak queue occupancy, up from 21. Queued audio excludes device and transport delay. Measure actual latency and CPU on hardware before release. Check resource use during simultaneous reconnects in Chrome.

## Verification on hardware

Follow the [upgrade and playback guide](testing-0.3.md) and verify version 0.3.1. Lower system volume and pause playback before replacing either client. Use non-sensitive audio. Restoring capture may return sound to the default speakers.

1. In Chrome, route a tab and immediately mute it during connection. Reopen the popup and try Restore All before the device finishes connecting. Confirm no late audio.
2. Set a quiet headset level, switch to a speaker, then switch back and mute while connecting. Confirm the level remains quiet after unmuting. Repeat with another active tab.
3. Disconnect and reconnect both devices with automatic reconnect enabled and disabled. Verify the badge, independent controls and cleanup. Test the popup after the service worker restarts.
4. For native tests, restore Chrome tab routes first. Route Chrome and Safari independently. Measure latency with loopback, monitor buffer events and check recovery after sleep. Follow the [full hardware matrix](../tests/README.md).
