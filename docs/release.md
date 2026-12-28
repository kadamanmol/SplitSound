# Release checklist

The repository contains a developer preview. All release gates below are open until documented evidence is attached to a release candidate.

## Mac

- [ ] Confirm the product name, unique bundle ID, developer team, distribution rights, support URL and final icon. Review Sparkle's resolved dependency version and licensing. Pin the tested resolution in Xcode.
- [ ] Build an archive on macOS with Xcode 16 or later for Intel and Apple Silicon. Replace local ad hoc signing with Developer ID Application signing. Keep hardened runtime enabled. Verify nested framework signatures and launch on a clean Mac without Xcode.
- [ ] Supply the HTTPS appcast address in SPLITSOUND_FEED_URL and the public EdDSA key in SPLITSOUND_PUBLIC_KEY via release build settings. Keep the private key in the signing service. Confirm release settings resolve to valid strings in the built app. Missing values disable updates.
- [ ] Run the [device matrix](../tests/README.md). Review the system permission copy, privacy manifest and actual network activity.
- [ ] Create a signed disk image containing SplitSound.app and an Applications shortcut. Submit it to Apple's notarization service, verify acceptance, staple the ticket and confirm Gatekeeper accepts the downloaded image on a clean Mac.
- [ ] Use Sparkle's release tools to sign an update and generate its appcast entry. Test a signed upgrade from the previous build, rejection of a modified package, and recovery if the feed is unavailable.
- [ ] Publish the tested image, checksums, release notes and support link only after approval. Keep an earlier signed build available for rollback. Never commit credentials or notarization secrets.

## Chrome

- [ ] Type-check the policy and regenerate the extension module if necessary. Verify the shipped policy and adapters using [the checks](../tests/README.md).
- [ ] Confirm a stable extension ID, store icons, screenshots, permission explanations and publicly accessible [privacy notice](privacy.md). Check the device list and grant lifetime with the release ID.
- [ ] Package only the contents of chrome/extension with manifest.json at the archive root. Exclude tests, development tools, keys and repository metadata.
- [ ] Complete the Chrome Web Store privacy disclosures. Submit for review after the hardware checks and approval. Stage rollout and keep the prior source available for a corrective release with an incremented version.

## Support

Use opt-in user reports and reproducible tests. Record only the relevant release version, OS and browser version, reproduction steps and non-sensitive error codes. Never request a recording, login credential, browsing history or unredacted desktop screenshot.
