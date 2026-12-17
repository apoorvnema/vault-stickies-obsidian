# Vault Stickies Bridge (Obsidian plugin)

Connects Obsidian with the Vault Stickies app.

| | Desktop Obsidian | Mobile Obsidian |
|---|---|---|
| "Stickies" badge on the managed folder | ✓ | ✓ |
| Ribbon button / commands: board, new sticky, show stickies | starts `vault-stickies.exe` | opens `vaultstickies://` links (Android app) |
| "Open as sticky" on notes in that folder (right-click, tab menu, command) | ✓ | ✓ (Android app) |

The plugin finds the folder through the `.stickies.json` file the app writes into
the folder it manages. That file also says where the app is installed. If the file hasn't synced to a phone, the plugin uses the last folder it found. You can also turn detection off and type the folder name in the plugin's settings.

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

## App launch arguments

```
vault-stickies.exe --board            open the notes board
vault-stickies.exe --new              new sticky
vault-stickies.exe --show-stickies    show all open stickies
vault-stickies.exe --open "Note.md"   open that note as a sticky
```

If the app is already running, the request is passed to the running copy.
