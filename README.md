# Substreamer Fork

An unofficial, personal fork of [Substreamer](https://github.com/ghenry22/substreamer) by
[ghenry22](https://github.com/ghenry22), a music client for Subsonic-compatible servers. All
credit for the app goes to upstream. This fork adds a few changes on top and publishes its own
Android APK.

- Based on upstream **8.1.9** (`master` of this repo mirrors upstream `master`).
- Fork changes live on the `release` branch.
- Android only (arm64). I don't use iOS: there is no iOS build, and iOS changes are out of scope
  for this fork. Shared code may still touch iOS files, but they are not built or tested here.
- License: [GPL-3.0](LICENSE), same as upstream.

For the official app, features, support and translations, use the
[upstream repository](https://github.com/ghenry22/substreamer). Please don't report fork-only
problems upstream.

## Personal use and no warranty

This fork is for my own personal use. It is shared as is, without any warranty, and I accept no
liability for anything that happens from using it, including data loss on your device or your
server. Use it at your own risk. GPL-3.0 sections 15 and 16 apply in full.

## What the fork adds

Everything here is on `release` and not on upstream `master`
(`git log master..release`).

| Change | Status upstream |
| --- | --- |
| Navidrome play history import (see below) | Fork only |
| The top search bar filters the list on screen in Library and Favorites, and a search inside each playlist (see below) | Fork only |
| Resume the last queue when a media button (Bluetooth, One UI "Play last song", Waze) starts the app from cold, instead of an ANR | Open upstream as [#348](https://github.com/ghenry22/substreamer/pull/348) |
| Register as a music app, so system music shortcuts (One UI's play-music button) can open it | Open upstream as [#349](https://github.com/ghenry22/substreamer/pull/349) |
| Separate app id `com.ghenry22.substream2.fork`, named "Substreamer Fork" | Fork only |
| Signed release APKs on GitHub releases, built by `.github/workflows/fork-release.yml` | Fork only |

### Navidrome play history

My Listening normally counts only plays this install finished. With this feature, plays you
made in the Navidrome web UI, other apps and other devices show up there too.

- **Requires Navidrome 0.64.0 or newer.** Older Navidrome versions show "Not available on this
  server". Other server types never see the setting.
- **Where:** Settings → Library & Data → Listening History → **Import server play history**. It
  is on by default. The same card shows the last import time and how many plays were imported
  and skipped.
- **When it runs:** after the startup library sync, when you pull to refresh My Listening, and
  after the app submits scrobbles. Never offline.
- **Read-only:** it never writes to the server. Plays are still sent the normal way.
- **No double counting:** every play this app submits also comes back from the server. A server
  play is skipped when this install already has a play of the same song in the same second. Each
  imported play keeps the server's row id, so importing it again does nothing.

Known limits:

- **Late plays are missed.** The import resumes from the newest play it has seen. If another
  client uploads an offline queue later, plays timestamped before that point are not picked up.
- **Backup restore in Replace mode.** Replace swaps your whole local history for the backup but
  leaves the import position where it was, so server plays imported after that backup was made
  don't come back. Restore with Merge to keep them.
- Plays of songs that no longer exist on the server are skipped.

Endpoint, auth and paging details: [SERVERS.md](SERVERS.md#navidrome-play-history).

### Search

The top search bar does different things depending on the tab:

- **Home and Search:** searches your whole library, as upstream does.
- **Library and Favorites:** filters the list on screen instead. The bar says what it filters
  ("Filter albums", "Filter songs" and so on) and follows the selected segment. The text stays
  when you switch segments, and each tab keeps its own text, separate from Home's search.
  - Songs and albums match on title and artist; artists and playlists on name.
  - It combines with the Downloaded and Favorites buttons, so it works offline too.
  - While the bar has text, matches are listed best first and the A–Z scroller is hidden.
- **Inside a playlist:** a "Search in playlist" field at the top narrows the tracks by title,
  artist or album. While it has text, the cover and playlist info are hidden so the matches stay
  above the keyboard. Tapping a match plays it as part of the whole playlist, and Play and
  Shuffle always use the whole playlist. The field is hidden while editing a playlist.

Matching ignores case and accents ("cafe" finds "Café Del Mar"), finds text inside a word, and
tolerates typos ("raod trip" finds "Road Trip").

## Download and updates with ObtainX

Releases are on the [releases page](https://github.com/BUR4KBEY/substreamer/releases). Each
has one APK named `Substreamer-v<version>-<n>-fork-release.apk`, for example
`Substreamer-v8.1.9-3-fork-release.apk`. Releases before the tag scheme changed used
`v8.1.9-fork.<n>` (for example `Substreamer-v8.1.9-fork.2-release.apk`).

[ObtainX](https://github.com/bikram-agarwal/ObtainX) installs and updates apps from GitHub
releases:

1. Install ObtainX ([F-Droid](https://f-droid.org/packages/dev.bikram.obtainx/) or its GitHub
   releases).
2. Open **Add app** and paste `https://github.com/BUR4KBEY/substreamer` into **App source URL**.
3. Leave **Include prereleases** off and skip the APK filter: each release has exactly one APK.
4. Add the app, then install it from its page.
5. Optional, to check the build attestation on every update: add a GitHub personal access token
   under Settings → **Source-specific**, then set the app's **GitHub Build Verification** to
   **Audit Only** (show the result) or **Enforce** (block unverified builds). A good release
   shows **Verified Build**.

ObtainX then offers each new release as an update.

### Signing and the Play Store app

The workflow re-signs the APK with the fork's own release key (stored as repository secrets) and
uses its own app id. So the fork:

- installs next to the Play Store Substreamer, as a separate app with its own data;
- can't update a Play Store install, and the Play Store can't update it;
- needs its own server login and downloads.

### Verify a download yourself

Each APK has a GitHub build provenance attestation, which ties the exact file to the workflow
run that built it:

```sh
gh attestation verify Substreamer-v8.1.9-3-fork-release.apk --repo BUR4KBEY/substreamer
```

## How releases are made

1. Merge changes into `release`. Pushing the branch builds nothing.
2. Tag the commit on `release` as `v<upstream version>-<n>-fork` and push the tag, for example
   `git tag v8.1.9-3-fork && git push origin v8.1.9-3-fork`.
3. The [Fork release](.github/workflows/fork-release.yml) workflow builds the arm64 APK, signs
   it, attests it and publishes the GitHub release.

Tag rules the workflow enforces or depends on:

- `<upstream version>` must equal `expo.version` in `app.json`.
- `<n>` is 1 to 9. The Android versionCode is the upstream versionCode times 10 plus `<n>`, so
  each new tag on the same upstream version needs a higher `<n>` than the last release, or
  Android refuses the update. `v8.1.9-fork.2` was released, so the next tag is `v8.1.9-3-fork`
  or higher.
- After rebasing on a new upstream version, `<n>` starts again at 1.

## Building from source

Same as upstream: see [CONTRIBUTING.md](CONTRIBUTING.md).
