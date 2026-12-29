# SplitSound for Chrome

[Read the user guide](../docs/SplitSound-User-Guide.pdf) · [Download the offline HTML guide](https://github.com/kadamanmol/SplitSound/raw/refs/heads/main/docs/SplitSound-User-Guide.html)

Use the extension for two videos in different Chrome tabs. Each tab can use a different named speaker or headset. Chrome 116 or later is required. The extension is a developer preview.

## Install

1. Download the repository from GitHub using Code > Download ZIP. Extract the archive.
2. Open `chrome://extensions`, enable Developer mode, select **Load unpacked** and choose [chrome/extension](extension), the folder containing manifest.json. Keep it in place. Pin SplitSound.
3. Play a video on an ordinary website. Click SplitSound. If outputs are missing, choose **Find speakers and headphones** and read the permission explanation. Use the output picker where available. Some versions of Chrome require microphone permission before revealing devices.
4. Return to the video and choose the speaker, then **Route Tab**. Repeat on a second tab with the headset. Keep Chrome on its normal output in the native Mac mixer.
5. Adjust volume and mute in either popup. Expand **Manage other tabs** to manage existing routes. **Restore** and **Restore All** return sound to normal. Turn down the system volume first.

Routing follows the captured tab across page changes. Titles in the list reflect the start of capture. Close or restore a tab to stop capture. An orange warning badge means a route needs attention. Restart capture after browser restart or extension reload. Chrome internal pages and protected media are unsupported.

## Development

The browser package is directly loadable. The policy lives in [src/router.ts](src/router.ts). Its JavaScript counterpart is bundled in the extension folder. TypeScript 5 with the checked-in configuration can emit the policy. The service worker, media adapters and views are native ES modules. No runtime dependencies, broad host permissions or page injections are used.

[Tests](../tests/README.md) | [Privacy](../docs/privacy.md)
