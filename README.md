# Vault Stickies Bridge (Obsidian plugin)

Connects Obsidian with the Vault Stickies app.

| | Desktop Obsidian | Mobile Obsidian |
|---|---|---|
| "Stickies" badge on the managed folder | ✓ | ✓ |
| Ribbon button / commands: board, new sticky, show stickies | opens `vaultstickies://` links (Windows app) | opens `vaultstickies://` links (Android app) |
| "Open as sticky" on notes in that folder and its project folders (right-click, tab menu, command) | ✓ | ✓ (Android app) |
| Sync button and "last synced" in the apps (needs Remotely Sync or Remotely Save) | ✓ | ✓ |

The plugin finds the folder through the `.stickies.json` file the app writes into
the folder it manages. If the file hasn't synced to a phone, the plugin uses the last folder it found. You can also turn detection off and type the folder name in the plugin's settings.

Folders in the Stickies folder are the apps' projects, and a folder called `Journal`
holds a daily journal with a note per day (`Journal/2026-12-29.md`). To write in the
same journal from Obsidian, set **Settings → Daily notes → New file location** to that
folder and keep the date format `YYYY-MM-DD`.

One plugin works on both desktop and mobile Obsidian.

Get the apps:
- Windows: [vault-stickies-desktop](https://github.com/apoorvnema/vault-stickies-desktop/releases/latest)
- Android: [vault-stickies-mobile](https://github.com/apoorvnema/vault-stickies-mobile/releases/latest)

## Install

**With BRAT (easiest, gets updates):** install the *BRAT* community plugin.
Run **BRAT: Add a beta plugin**, enter `apoorvnema/vault-stickies-obsidian`,
then enable **Vault Stickies Bridge** under Settings → Community plugins.
Do this on each device: plugins don't travel with most sync tools.

**By hand:** download `main.js`, `manifest.json` and `styles.css` from the
[latest release](https://github.com/apoorvnema/vault-stickies-obsidian/releases/latest)
into `<vault>/.obsidian/plugins/vault-stickies-bridge/`, then enable it.

## Releasing

Bump `version` in `manifest.json` and add it to `versions.json`. Then push a tag
with the same number, without a `v` (for example `git tag 1.0.1 && git push origin 1.0.1`).

## Sync and "last synced"

The apps' **Sync** button opens `obsidian://vault-stickies?vault=<vault>&run=sync`.
The plugin then runs the sync command of Remotely Sync (`remotely-secure`), or of
Remotely Save (`remotely-save`) when that is the one installed. After every run
(manual, scheduled or on save), it writes the result to `.stickies-sync.json` in
the Stickies folder:

```json
{ "vault": "Vault", "device": "desktop", "syncing": false, "last_ok": 1766050000000, "last_error": null, "updated": 1766050000000 }
```

Both plugins skip dot-files, so each device keeps its own copy of this file.

## Taking turns with the app's own sync

The apps can also sync the Stickies folder themselves (WebDAV, S3, or a phone
paired with the desktop app). When Obsidian syncs the same vault on the same
device, the two take turns so they never sync at the same moment, which would
make needless conflict copies:

- While the app syncs, it writes `.stickies-app-sync.json` in the Stickies folder
  (`{"app": "Vault Stickies", "enabled": true, "backend": "s3", "syncing": true, "updated": <ms>, ...}`).
  Before any Obsidian sync starts (its button, schedule, on save, or the apps), the
  plugin waits while that flag is up.
- While Obsidian syncs, `.stickies-sync.json` says `"syncing": true`, and the app waits.
- If both start at once, the app gives way.
- **On the desktop the app goes first.** Before Obsidian syncs, the plugin writes
  `.stickies-app-sync-request.json` (`{"requested": <ms>}`); the app syncs at once and
  Obsidian waits for it (5 s for the app to start, then up to 90 s). Remotely Sync keeps
  the newest copy of a note edited on two devices, while the app merges the edits, so
  this way Remotely Sync only meets notes the app has already merged. The phone app
  can't be woken in the background, so on phones Obsidian doesn't wait for this.
- A flag not refreshed for 3 minutes is ignored, and neither side waits more than
  90 seconds, so a crash can't block sync.

The plugin's settings show whether the app syncs by itself on this device, and
when it last synced. They also say so when the installed sync plugin can't be
hooked into, because then the two can't take turns.

**Without bringing Obsidian to the front:**
- **Windows:** when Obsidian is already running, the app doesn't open a link. It writes
  `.stickies-sync-request.json` (`{"requested": <ms>}`) instead, and the plugin notices
  it within 3 seconds and syncs. When Obsidian isn't running, the app opens the link with
  `&back=1`, and the plugin minimizes Obsidian once the sync ends.
- **Android:** Obsidian can't run while it's in the background, so the app opens the
  link with `&back=1`. When the sync ends, the plugin opens `vaultstickies://board` to
  bring you back.

## Permissions

The plugin doesn't use Node's `fs` or `child_process`. It opens the apps with
`vaultstickies://` links, reads and writes only `.stickies.json`, `.stickies-sync.json`
`.stickies-app-sync.json` (read only) and `.stickies-app-sync-request.json` through the vault adapter, and lists folders, not notes,
to find the Stickies folder.

## Build

```
npm ci
npm run build   # writes main.js from src/main.js
npm test        # the turn-taking checks, with a fake Obsidian
```

## App launch arguments

```
vault-stickies.exe --board            open the notes board
vault-stickies.exe --new              new sticky
vault-stickies.exe --show-stickies    show all open stickies
vault-stickies.exe --open "Note.md"   open that note as a sticky
```

If the app is already running, the request is passed to the running copy.
