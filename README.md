<img src="chrome/extension/icons/app-128.png" width="72" alt="">

# SplitSound

Play one video through a Bluetooth speaker and another through headphones on the same Mac.

[Read the user guide](docs/SplitSound-User-Guide.pdf) · [Download the offline HTML guide](https://github.com/kadamanmol/SplitSound/raw/refs/heads/main/docs/SplitSound-User-Guide.html)

**The problem**  
Most apps follow the Mac's default sound output. Changing it can move both videos to the same device. Two tabs in a single browser are even harder to separate.

**How SplitSound solves it**  
The menu bar app routes each application's live audio to a selected output. The Chrome extension does the same for individual tabs. Each route has its own volume, mute and restore controls.

## Index

| Start here | What you will find |
| --- | --- |
| [User guide](docs/SplitSound-User-Guide.pdf) | Set up two videos, adjust sound and restore playback |
| [Mac app](macOS/README.md) | Build and use the menu bar mixer with separate applications |
| [Chrome extension](chrome/README.md) | Route two YouTube tabs in one browser |
| [Architecture](docs/architecture.md) | Directory map, audio flow and recovery rules |
| [Testing](tests/README.md) | Simulated checks and the hardware test matrix |
| [Privacy](docs/privacy.md) | Permissions, local preferences and data handling |
| [Release checklist](docs/release.md) | Signing, notarization, updates and store submission |

## Which one do I need?

| Playback | Use | Example |
| --- | --- | --- |
| Two applications | Mac app | Chrome to a speaker, Safari to headphones |
| Two Chrome tabs | Chrome extension | One YouTube tab to each device |

Start at low volume. Select each named output. Leave Chrome on its normal Mac output when using tab routing. **Restore All** returns playback to its normal path.

## Testing v0.3.1

[Review the fixes, timing results and remaining hardware checks](docs/testing-0.3.1.md). A pending tab can be muted or restored before it starts playing. Switching a live tab to a quieter saved output now uses the lower volume.

Read the [upgrade and verification guide](docs/testing-0.3.md) for the steps to replace a previous build. In particular, restore any existing routes before changing versions. If you use both clients, choose **Restore** for Chrome in the Mac mixer whenever the extension is routing tabs.

## Status

Pre-release source for macOS 14.2+ and desktop Chrome 116+. The hardware and distribution checks are still outstanding. This repository does not contain a notarized installer or a Chrome Web Store release.

Audio is processed on the device. If capture ends, the operating system or browser may resume playback through the default speakers. Do not rely on SplitSound for confidential playback.

[Report a problem](https://github.com/kadamanmol/SplitSound/issues) with the platform version, steps and expected behavior. Omit private tab titles, device identifiers and recordings.
