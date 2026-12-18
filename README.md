# Vault Stickies Bridge (Obsidian plugin)

Connects Obsidian with the Vault Stickies app.

| | Desktop Obsidian | Mobile Obsidian |
|---|---|---|
| "Stickies" badge on the managed folder | ✓ | ✓ |
| Ribbon button / commands: board, new sticky, show stickies | opens `vaultstickies://` links (Windows app) | opens `vaultstickies://` links (Android app) |
| "Open as sticky" on notes in that folder (right-click, tab menu, command) | ✓ | ✓ (Android app) |
| Sync button and "last synced" in the apps (needs Remotely Save) | ✓ | ✓ |

The plugin finds the folder through the `.stickies.json` file the app writes into
the folder it manages. If the file hasn't synced to a phone, the plugin uses the last folder it found. You can also turn detection off and type the folder name in the plugin's settings.

One plugin works on both desktop and mobile Obsidian.

Get the apps:
- Windows: [vault-stickies](https://github.com/apoorvnema/vault-stickies/releases/latest)
- Android: [vault-stickies-android](https://github.com/apoorvnema/vault-stickies-android/releases/latest)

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
The plugin then runs Remotely Save's sync command. After every Remotely Save run
(manual, scheduled or on save), it writes the result to `.stickies-sync.json` in
the Stickies folder:

```json
{ "vault": "Vault", "device": "desktop", "syncing": false, "last_ok": 1766050000000, "last_error": null, "updated": 1766050000000 }
```

Remotely Save skips dot-files, so each device keeps its own copy of this file.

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
`vaultstickies://` links, reads and writes only `.stickies.json` and
`.stickies-sync.json` through the vault adapter, and lists folders, not notes,
to find the Stickies folder.

## Build

```
npm ci
npm run build   # writes main.js from src/main.js
```

## App launch arguments

```
vault-stickies.exe --board            open the notes board
vault-stickies.exe --new              new sticky
vault-stickies.exe --show-stickies    show all open stickies
vault-stickies.exe --open "Note.md"   open that note as a sticky
```

If the app is already running, the request is passed to the running copy.
