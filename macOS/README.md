# SplitSound for Mac

[Read the user guide](../docs/SplitSound-User-Guide.pdf) · [Download the offline HTML guide](https://github.com/kadamanmol/SplitSound/raw/refs/heads/main/docs/SplitSound-User-Guide.html)

Use the menu bar mixer to send Chrome to a Bluetooth speaker and Safari to a headset. For two tabs in one Chrome window use [the extension](../chrome/README.md).

## Developer build

1. Use macOS 14.2 or later with Xcode 16 or later. Download and extract the GitHub source archive.
2. Open [SplitSound.xcodeproj](SplitSound.xcodeproj). Allow Xcode to resolve the Sparkle package. Choose the SplitSound scheme and My Mac. The development configuration uses local ad hoc signing.
3. Select Product > Run. Open the waveform circle in the menu bar. There is no Dock window.
4. Connect both devices. Start both videos at low volume. Choose a named output for each app. Allow system audio recording when macOS asks. If needed, use System Settings > Privacy & Security > Screen & System Audio Recording and reopen SplitSound.
5. Use the sliders, mute buttons and output menus. A saved selection is marked Recent. No route starts automatically on launch. **Restore** and **Restore All** return playback to the normal output. Lower system volume before restoring or quitting.

## Troubleshooting

- Browser audio may be attributed to a helper. Pause one source to identify it. Shared WebKit processes cannot always be assigned to a specific tab.
- A missing headset suspends playback where possible. Reconnect the same device or pick a replacement. If automatic reconnection is off, choose the output again.
- Protected media may produce silence. Check permissions, try ordinary speech, restore the route and use a stereo 44.1 or 48 kHz output. Bluetooth introduces delay.
- If capture is lost or the application exits, macOS may resume output through its default speakers. Do not rely on SplitSound to isolate confidential audio.
- Settings > About shows buffer events for current routes. A rising count can indicate an unstable device. Share only non-sensitive details when reporting problems.

[Architecture](../docs/architecture.md) | [Validation](../tests/README.md) | [Release prerequisites](../docs/release.md)
