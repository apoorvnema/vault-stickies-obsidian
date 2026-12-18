// Vault Stickies Bridge: connects Obsidian to the Vault Stickies apps.
// - Ribbon button, commands and menu items open the app through
//   vaultstickies:// links (Windows app and Android app register them).
// - The folder the app manages gets a "Stickies" badge.
// - Sync: obsidian://vault-stickies?run=sync (or a newer .stickies-sync-request.json
//   while Obsidian is open) runs a Remotely Save sync; with &back=1 the app
//   is brought back (phone) or Obsidian is minimized (desktop) when it ends.
//   The result is
//   and every sync's result is written to `.stickies-sync.json` in that folder
//   so the apps can show "Synced 2 min ago". Dot-files stay on this device.
const { Plugin, Notice, Platform, PluginSettingTab, Setting, TFile, TFolder } = require("obsidian");

const MARKER = ".stickies.json";
const STATUS = ".stickies-sync.json";
// The Windows app writes this when Obsidian is already running, so a sync can
// start without bringing Obsidian to the front.
const REQUEST = ".stickies-sync-request.json";
const SYNC_PLUGIN = "remotely-save";
const DEFAULTS = { folder: "", autoDetect: true };

module.exports = class StickiesBridge extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    delete this.settings.exe; // older versions launched the exe directly
    this.status = { syncing: false, lastOk: null, lastError: null };
    this.styleEl = document.createElement("style");
    this.styleEl.id = "vault-stickies-bridge-badge";
    document.head.appendChild(this.styleEl);
    this.register(() => this.styleEl.remove());

    this.addRibbonIcon("sticky-note", "Open Stickies", () => this.launch("board"));

    this.addCommand({ id: "open-board", name: "Open notes board", callback: () => this.launch("board") });
    this.addCommand({ id: "new-sticky", name: "New sticky", callback: () => this.launch("new") });
    this.addCommand({ id: "show-stickies", name: "Show stickies on desktop", callback: () => this.launch("show") });
    this.addCommand({
      id: "open-current",
      name: "Open current note as sticky",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!this.isManaged(file)) return false;
        if (!checking) this.launch("open", file);
        return true;
      },
    });
    this.addCommand({ id: "rescan", name: "Find the Stickies folder again", callback: () => this.detect(true) });

    // obsidian://vault-stickies?vault=<name>&run=sync (sent by the apps' Sync button)
    this.registerObsidianProtocolHandler("vault-stickies", (params) => {
      if (params.run === "sync") this.app.workspace.onLayoutReady(() => this.syncNow({ back: params.back === "1" }));
    });

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (this.isManaged(file)) {
          menu.addItem((i) => i.setTitle("Open as sticky").setIcon("sticky-note").onClick(() => this.launch("open", file)));
        } else if (file instanceof TFolder && this.isManagedFolder(file)) {
          menu.addItem((i) => i.setTitle("Open Stickies").setIcon("sticky-note").onClick(() => this.launch("board")));
          menu.addItem((i) => i.setTitle("New sticky").setIcon("plus").onClick(() => this.launch("new")));
        }
      })
    );

    this.addSettingTab(new BridgeSettings(this.app, this));
    this.paint();
    this.app.workspace.onLayoutReady(async () => {
      await this.detect(false);
      this.watchSync();
    });
    this.loadedAt = Date.now();
    this.handledRequest = 0;
    this.registerInterval(window.setInterval(() => this.checkRequest(), 3000));
  }

  // ------------------------------------------------------------ folder

  /** Folders of the vault, walked from the root (only folders, never notes). */
  folders() {
    const out = [];
    const walk = (f) => {
      out.push(f);
      for (const c of f.children) if (c instanceof TFolder) walk(c);
    };
    walk(this.app.vault.getRoot());
    return out;
  }

  /** Looks for the app's marker file in the vault's folders. */
  async detect(verbose) {
    if (!this.settings.autoDetect) {
      this.paint();
      if (verbose) new Notice("Automatic detection is off; using the folder from settings.");
      return;
    }
    const adapter = this.app.vault.adapter;
    let found = null;
    for (const f of this.folders()) {
      const p = f.isRoot() ? MARKER : `${f.path}/${MARKER}`;
      try {
        if (await adapter.exists(p)) {
          found = f.isRoot() ? "/" : f.path;
          break;
        }
      } catch (_) {}
    }
    // On a phone the marker may not be there: keep the last known folder.
    if (found) {
      this.settings.folder = found;
      await this.saveData(this.settings);
    }
    this.paint();
    if (verbose) {
      new Notice(this.settings.folder ? `Stickies folder: ${this.settings.folder}` : "No Stickies folder found in this vault.");
    }
  }

  paint() {
    const f = this.settings.folder;
    if (!f) {
      this.styleEl.textContent = "";
      return;
    }
    const sel = `.nav-folder-title[data-path="${CSS.escape(f)}"]`;
    this.styleEl.textContent = `
${sel} .nav-folder-title-content::after {
  content: "Stickies";
  margin-left: 6px; padding: 0 6px; border-radius: 8px;
  font-size: 0.72em; line-height: 1.6; vertical-align: 1px;
  background: #fbe68a; color: #5c4a00;
}
${sel} { --nav-item-color: var(--text-normal); }`;
  }

  isManagedFolder(folder) {
    const f = this.settings.folder;
    if (!f || !folder) return false;
    return f === "/" ? folder.isRoot() : folder.path === f;
  }

  isManaged(file) {
    return file instanceof TFile && file.extension === "md" && this.isManagedFolder(file.parent);
  }

  // ------------------------------------------------------------ sync

  syncPlugin() {
    const p = this.app.plugins && this.app.plugins.plugins;
    return p ? p[SYNC_PLUGIN] : null;
  }

  /** Records the result of every Remotely Save run, however it was started. */
  watchSync() {
    const rs = this.syncPlugin();
    if (!rs || typeof rs.updateLastSyncMsg !== "function") {
      // Remotely Save may load after this plugin; try again shortly.
      if (!this.syncRetry) this.syncRetry = window.setTimeout(() => this.watchSync(), 5000);
      return;
    }
    if (this.unwatch) return;
    const original = rs.updateLastSyncMsg;
    const self = this;
    // updateLastSyncMsg(trigger, status, lastSuccessMillis, lastFailedMillis)
    rs.updateLastSyncMsg = function (trigger, state, ok, failed) {
      try {
        if (state === "syncing" && !self.status.syncing) self.record({ syncing: true });
        else if (state === "not_syncing" && (ok || failed)) {
          self.record(ok ? { syncing: false, lastOk: ok } : { syncing: false, lastError: failed });
          self.afterSync();
        }
      } catch (_) {}
      return original.apply(this, arguments);
    };
    this.unwatch = () => {
      if (rs.updateLastSyncMsg !== original) rs.updateLastSyncMsg = original;
    };
    this.register(this.unwatch);
  }

  /** A sync asked for through the request file (desktop app, Obsidian already open). */
  async checkRequest() {
    const folder = this.settings.folder;
    if (!folder) return;
    const path = folder === "/" ? REQUEST : `${folder}/${REQUEST}`;
    try {
      const st = await this.app.vault.adapter.stat(path);
      if (!st || st.mtime <= this.handledRequest) return;
      this.handledRequest = st.mtime;
      const req = JSON.parse(await this.app.vault.adapter.read(path));
      // Ignore requests from before Obsidian started, except very recent ones.
      if (!req.requested || req.requested < this.loadedAt - 60000) return;
      this.syncNow({ back: false });
    } catch (_) {}
  }

  /** After a sync the app asked for with back=1: return the user to it. */
  afterSync() {
    const back = this.backAfterSync;
    this.backAfterSync = false;
    if (!back) return;
    if (Platform.isMobile) {
      window.open("vaultstickies://board");
      return;
    }
    try {
      require("electron").remote.getCurrentWindow().minimize();
    } catch (_) {}
  }

  async syncNow(opts = {}) {
    this.backAfterSync = !!opts.back;
    if (!this.syncPlugin()) {
      new Notice("Install and set up the Remotely Save plugin to sync from Vault Stickies.");
      return;
    }
    this.watchSync();
    const ok = this.app.commands.executeCommandById(`${SYNC_PLUGIN}:start-sync`);
    if (!ok) new Notice("Couldn't start Remotely Save.");
  }

  async record(change) {
    Object.assign(this.status, change);
    const folder = this.settings.folder;
    if (!folder) return;
    const path = folder === "/" ? STATUS : `${folder}/${STATUS}`;
    const data = {
      vault: this.app.vault.getName(),
      device: Platform.isMobile ? "phone" : "desktop",
      syncing: this.status.syncing,
      last_ok: this.status.lastOk,
      last_error: this.status.lastError,
      updated: Date.now(),
    };
    try {
      await this.app.vault.adapter.write(path, JSON.stringify(data, null, 2));
    } catch (_) {}
  }

  // ------------------------------------------------------------ launching

  // Both apps handle vaultstickies://board, /new, /show and /open?note=<file name>.
  launch(kind, file) {
    const q = kind === "open" && file ? `?note=${encodeURIComponent(file.name)}` : "";
    window.open(`vaultstickies://${kind}${q}`);
  }
};

class BridgeSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    const p = this.plugin;
    containerEl.empty();

    new Setting(containerEl)
      .setName("Find the folder automatically")
      .setDesc("Uses the .stickies.json file that Vault Stickies keeps in the folder it manages.")
      .addToggle((t) =>
        t.setValue(p.settings.autoDetect).onChange(async (v) => {
          p.settings.autoDetect = v;
          await p.saveData(p.settings);
          if (v) await p.detect(false);
          this.display();
        })
      );

    new Setting(containerEl)
      .setName("Stickies folder")
      .setDesc("Vault folder shown as managed by Stickies.")
      .addText((t) =>
        t
          .setPlaceholder("Sticky")
          .setValue(p.settings.folder)
          .setDisabled(p.settings.autoDetect)
          .onChange(async (v) => {
            p.settings.folder = v.trim().replace(/^\/+|\/+$/g, "");
            await p.saveData(p.settings);
            p.paint();
          })
      );

    const rs = p.syncPlugin();
    new Setting(containerEl)
      .setName("Sync from the apps")
      .setDesc(
        rs
          ? "The Sync button in Vault Stickies runs Remotely Save here, and the apps show when the last sync finished."
          : "Install the Remotely Save plugin to use the Sync button in Vault Stickies."
      )
      .addButton((b) => b.setButtonText("Sync now").setDisabled(!rs).onClick(() => p.syncNow()));
  }
}
