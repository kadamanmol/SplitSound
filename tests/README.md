# Validation

## v0.3.1 regression suite

[The test entry point](checks.test.mjs) uses the Node.js test runner in a trusted development checkout. It loads seven client files and uses in-memory mock devices and a virtual clock. It checks 117 integration scenarios, 100,000 routing commands and 6,688 virtual buffer trials. The buffer tests exercise 576 baseline configurations, 4,320 extended configurations and 1,792 trials with delayed input. The harness uses dynamic function evaluation only in the test environment. It is outside the extension package. Run each legacy suite in a separate process to avoid sharing mocked globals.

[Current results and verification steps](../docs/testing-0.3.1.md) · [Physical testing guide](../docs/testing-0.3.md)

## Deterministic checks

- [Chrome routing tests](chrome/router.test.mjs) exercise the shipped router with simulated endpoints. A JavaScript ESM test host can load this entry point directly. It throws on a failed assertion and reports the check count. It needs no Chrome APIs or device permissions.
- [Browser adapter tests](chrome/engine.test.mjs) simulate tab tracks, sink validation, output failure, device events, competing tabs and capture shutdown. Load this entry point in a separate JavaScript ESM test process. It replaces browser globals for the lifetime of the test.
- [Mac policy tests](macOS/PolicyTests.swift) use the actual policy source. Open the root [Swift package](../Package.swift) in Xcode, choose the package scheme and select Product > Test. These tests cover output identity, disabled reconnection, gain bounds, mute and persisted fields. Build the separate [Mac project](../macOS/SplitSound.xcodeproj) to test the full application.
- Simulations cannot verify Core Audio behavior, actual browser capture permissions or Bluetooth latency.

## Integration and hardware matrix

Begin at low volume. Use two distinct speaking voices and non-sensitive video. For each case record the client version, OS version, hardware class and pass or fail. Run on Intel and Apple Silicon, at 44.1 and 48 kHz, with wired, USB and Bluetooth devices. Include two simultaneous Bluetooth outputs when supported by the Mac.

| Case | Expected result |
| --- | --- |
| First launch, grant and deny permissions | No capture before a user selection. Refusal leaves usable controls and guidance. |
| Chrome and Safari on Mac | Independent audio and gain, unchanged system default, no duplicate playback. |
| Two Chrome tabs | Each tab is audible only at its selected output. Closing the popup or restarting the worker does not stop the live mixer. |
| Switch to a missing or unsupported device | Existing output survives and an error is shown. |
| Disconnect a muted headset and reconnect | Other audio is unaffected. Only the same device may resume. Mute and gain persist. |
| Disconnect with auto reconnect off | Output waits for explicit selection. Check the warning if capture itself ends. |
| Browser helper replacement or process exit | Refresh membership where possible. Check recovery notice and confirm terminated routes are cleaned up. |
| Change output sample rate, sleep and wake | No crash or stale audio replay. Routes recover or display an actionable warning. |
| Revoked permission, protected stream or browser reload | Recovery path remains available. Check for silence or a return to default playback. |
| Change tab page while routed | Capture follows the tab until Restore or close. |
| Restore and quit repeatedly | All outputs return to normal. Check for leaked taps, aggregates, captures and callbacks. |
| Clear suggestions and relaunch | Device suggestions disappear. No automatic capture. |
| Accessibility | Verify VoiceOver, keyboard operation, increased contrast, Reduce Motion, Reduce Transparency and light/dark appearance. |

## Performance gates

Measure release builds with Instruments and a loopback device. Compare against direct playback on the same hardware. Record the reference machine and sample sizes. These are acceptance targets, not measurements.

- Menu opens under 100 ms and cold launch under one second on reference Apple Silicon.
- Idle CPU below 0.5% of one core, two active routes below 5%, memory below 100 MB.
- Additional wired latency below 30 ms. Report Bluetooth transport latency separately.
- Restore a route within three seconds of the same output becoming available.
- Eight hours of simultaneous playback without crashes or sustained dropouts. Exercise rapid switching, 100 repeated restores and injected teardown failures under address and thread sanitizers in separate debug runs.
