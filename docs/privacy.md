# Privacy and permissions

SplitSound processes audio on the computer where it runs. Neither client saves recordings, sends audio to a server, injects scripts into websites, uses analytics, or requires an account.

## Mac

- **System audio recording** allows a private process tap to receive live audio from the selected app. The mixer discovers audio processes, application identities, devices and sample rates to populate the menu. Audio samples pass through short memory buffers.
- **Preferences** can store the app bundle identifier, selected device UID and volume level in local user defaults. Unidentified processes have no persistent entry. Disable remembering or use Clear Suggestions in Settings > Audio.
- **Open at login** is optional. Capture always requires an explicit output selection after a fresh launch.
- **Updates** are disabled in development builds without a configured feed and public signing key. In a configured release, Sparkle contacts the update host to check for new versions. The host can receive ordinary network metadata such as an IP address. No audio or app routing data is part of the update request.

## Chrome

| Permission | Purpose |
| --- | --- |
| activeTab | Read the invoked tab's title and check that it is a normal web page |
| tabCapture | Capture live audio from the explicitly selected tab |
| offscreen | Keep the mixer alive after the popup closes |
| storage | Store local preferences and temporary capture warnings |

The extension keeps active tab titles, tab IDs and selected output names in memory to display routes. Browser session storage holds routed tab IDs to detect capture loss after a worker restart. A warning can retain an affected tab ID until dismissed. No page history or tab titles are written to persistent storage. Local settings may include the preferred output ID and per-device volume. Disable remembering in Settings to clear suggestions.

If the browser supports an output chooser, select each device using that chooser. Otherwise Chrome can require microphone permission before it reveals named speakers. Only the Find devices button requests that access. It opens the default input briefly and stops each microphone track immediately. The mixer never connects microphone samples to playback or recording. Chrome may retain the grant until revoked through its permissions settings.

## Returning to normal playback

Restore ends the affected route. Closing a tab stops its capture. Routing can continue in a tab after it navigates to another page. Quit the Mac app or choose Restore All to reset its routes. Removing an app or revoking permission can cause immediate playback on the default speakers. A disconnected device, crashed mixer, or interrupted capture can have the same effect. Pause sensitive media before any change.

For a privacy question use the repository's issue tracker without including recordings, private page titles or device identifiers.
