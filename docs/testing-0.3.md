# Testing SplitSound 0.3.0

This development snapshot updates the Mac app and Chrome extension. It has no installer, automatic upgrade or background service. The Mac app requires Xcode. All changes are in source unless you build or reload them.

## Safely switch versions

1. Pause both videos and lower the system volume. Choose Restore All in each running client. Quit the old Mac app. Restoring or quitting can send sound through the default speakers.
2. Keep the prior source folder until testing is complete. Extract this version into a different folder.
3. For the [Mac app](../macOS/README.md), open macOS/SplitSound.xcodeproj and run the SplitSound scheme on My Mac. Settings > About should show 0.3. macOS can request audio capture access again after a developer rebuild.
4. For [Chrome](../chrome/README.md), disable the previous unpacked extension before loading the new chrome/extension folder. Verify 0.3.0 in chrome://extensions. Chrome can assign a new extension ID to a different directory. Device permissions and remembered choices might need setup again.
5. Test each client separately first. For two Chrome tabs, leave Chrome on System Default in the Mac mixer. For Chrome plus Safari managed by the Mac app, restore the extension's tab routes first. Both clients can stay installed.
6. To roll back, pause and restore again. Quit the test app and disable its extension before reopening the previous versions.

## Five-minute playback check

Use two non-sensitive speaking videos with clearly different voices. Do not test with private calls.

- Send one tab to the speaker and the other to headphones. Mute each independently. Verify that only the intended voice disappears.
- Switch a playing tab to another device and press Restore All during setup. Confirm no route comes back once the device finishes connecting.
- Disconnect the headset while the other stream is playing. Confirm the speaker stream remains controllable. Reconnect with auto reconnect on, then repeat with it off. A dropped capture can return audio to the default speakers.
- Repeat with Chrome and Safari through the Mac app. Change the output while moving the volume slider, then restore. Confirm no stuck muted apps or duplicate streams.
- Mac Settings > About shows anonymous route status, sample rates, maximum callback sizes, recent queued audio duration and buffer events. Queued duration is sampled before rendering and excludes transport delay. Observe whether buffer events keep increasing. Report version numbers, the operation and counts only. No tab titles, device IDs or recordings are needed.

## Test evidence

The baseline was [566f73f](https://github.com/kadamanmol/SplitSound/commit/566f73f5b0fedaac93f7059d5113fe94d6f51f50). The cloud tests supplied the revision's client sources directly to the in-memory adapters.

| Check | v0.2 | v0.3 |
| --- | --- | --- |
| Original integration scenarios | 39 of 48 | 48 of 48 |
| Added cancellation and preference cases | Not scored | 7 of 7 |
| Existing router and engine checks | 29 of 29 | 29 of 29 |
| Sequential stress | 100,000 operations | 100,000 operations |
| Modeled underrun or trim scenarios | 378 of 576 | 0 of 576 |
| Modeled peak queue over 30 ms | 324 of 576 | 381 of 576 |

The nine previous failures involved delayed mute, restore racing a capture token, restore behind reconnects, reconnect before preferences loaded, redundant metadata writes, unavailable restore controls, incorrect mute feedback, overlapping preference saves and failed device discovery. The revised worker, mixer and popup passed each reproduced case.

The revised stress run released 15,147 simulated captures and 40,466 endpoints exactly once. The two eight-hour virtual timing runs used 48 to 48 kHz at 256/256 frames with zero drift and 44.1 to 48 kHz at 512/256 frames with +100 ppm. Neither produced a modeled buffer event.

## Latency tradeoff

The updated queue reserves at least one observed input block plus the resampled output slice and 32 filter frames. A configuration that cannot fit in the ring fails before replacing the live output. Buffering can increase delay on large blocks. In the subset with both blocks at most 512 frames, 21 of 216 cases exceeded 30 ms of peak occupancy, up from 10. Use physical loopback measurements to evaluate the latency target.

The model assumes regular callback timing and constant block sizes in each trial. It excludes hardware jitter, resampler fidelity, OS scheduling and Bluetooth transport. These are virtual results. Compilation, real Chrome permissions, simultaneous Mac and browser behavior, hardware latency, battery use, accessibility, signing and notarization remain unverified. See the [full matrix](../tests/README.md).
