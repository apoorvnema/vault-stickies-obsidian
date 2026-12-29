// Vault Stickies Bridge: connects Obsidian to the Vault Stickies apps.
// - Ribbon button, commands and menu items open the app through
//   vaultstickies:// links (Windows app and Android app register them).
// - The folder the app manages gets a "Stickies" badge.
// - Sync: obsidian://vault-stickies?run=sync (or a newer .stickies-sync-request.json
//   while Obsidian is open) runs a Remotely Sync (or Remotely Save) sync; with
//   &back=1 the app is brought back (phone) or Obsidian is minimized (desktop)
//   when it ends. Every sync's result is written to `.stickies-sync.json` in
//   that folder so the apps can show "Synced 2 min ago".
// - Taking turns: when the app syncs the folder itself, it writes
//   `.stickies-app-sync.json` while it syncs. Obsidian's sync then waits for it,
//   and the app waits while `.stickies-sync.json` says Obsidian is syncing, so
//   the two never sync at once and make needless conflict copies.
//   On the desktop the app also goes first: Remotely Sync keeps the newest copy
//   of a note edited in two places, while the app merges the edits, so Obsidian
//   should only meet notes the app has already merged.
//   Dot-files stay on this device.
const { Plugin, Notice, Platform, PluginSettingTab, Setting, TFile, TFolder } = require("obsidian");

const MARKER = ".stickies.json";
const STATUS = ".stickies-sync.json";
// The Windows app writes this when Obsidian is already running, so a sync can
// start without bringing Obsidian to the front.
const REQUEST = ".stickies-sync-request.json";
const APP_FLAG = ".stickies-app-sync.json";
// Asks the desktop app to sync before Obsidian does (see appFirst).
const APP_REQUEST = ".stickies-app-sync-request.json";
// How long the app has to start that sync before Obsidian goes on without it.
const APP_START_MS = 5000;
// Remotely Sync first; Remotely Save still works.
const SYNC_PLUGINS = [
  { id: "remotely-secure", name: "Remotely Sync" },
  { id: "remotely-save", name: "Remotely Save" },
];
// A flag not refreshed for this long is from a run that died.
const STALE_MS = 3 * 60 * 1000;
const MAX_WAIT_MS = 90 * 1000;
// How deep in project folders the apps look for notes, with the note itself.
const MAX_DEPTH = 8;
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

  /**
   * A note's path in the Stickies folder ("Plan.md", or "Work/Plan.md" in a
   * project), or null for a note the apps don't show.
   */
  notePath(file) {
    if (!(file instanceof TFile) || file.extension !== "md") return null;
    if (this.isManagedFolder(file.parent)) return file.name;
    const f = this.settings.folder;
    // When the whole vault is the Stickies folder, its folders aren't projects.
    if (!f || f === "/" || !file.path.startsWith(`${f}/`)) return null;
    const path = file.path.slice(f.length + 1);
    const parts = path.split("/");
    return parts.length <= MAX_DEPTH && !parts.some((n) => n.startsWith(".")) ? path : null;
  }

  isManaged(file) {
    return this.notePath(file) !== null;
  }

  // ------------------------------------------------------------ sync

  /** The installed sync plugin: { id, name, plugin }, or null. */
  syncTarget() {
    const p = this.app.plugins && this.app.plugins.plugins;
    if (!p) return null;
    for (const t of SYNC_PLUGINS) if (p[t.id]) return Object.assign({ plugin: p[t.id] }, t);
    return null;
  }

  syncPlugin() {
    const t = this.syncTarget();
    return t ? t.plugin : null;
  }

  flagPath(name) {
    const folder = this.settings.folder;
    if (!folder) return null;
    return folder === "/" ? name : `${folder}/${name}`;
  }

  /** The app's flag when it syncs the folder itself, or null. */
  async appSync() {
    const path = this.flagPath(APP_FLAG);
    if (!path) return null;
    try {
      if (!(await this.app.vault.adapter.exists(path))) return null;
      const f = JSON.parse(await this.app.vault.adapter.read(path));
      return f && f.enabled ? f : null;
    } catch (_) {
      return null;
    }
  }

  async appSyncing() {
    const f = await this.appSync();
    const now = Date.now();
    return !!(f && f.syncing && now - (f.updated || 0) < STALE_MS && (f.updated || 0) <= now + 60000);
  }

  /**
   * Desktop: asks the app (when it syncs this folder itself) to sync now and
   * waits for it to finish, so edits made elsewhere are merged by the app
   * before Remotely Sync, which keeps only the newest copy, looks at them.
   * The phone app can't be woken like this, so on mobile this does nothing.
   */
  async appFirst() {
    if (Platform.isMobile) return;
    if (!(await this.appSync())) return;
    const path = this.flagPath(APP_REQUEST);
    const asked = Date.now();
    try {
      await this.app.vault.adapter.write(path, JSON.stringify({ requested: asked }));
    } catch (_) {
      return;
    }
    const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
    let started = false;
    for (;;) {
      const f = await this.appSync();
      if (!f) return;
      if ((f.updated || 0) >= asked) {
        if (!f.syncing) return; // done
        started = true;
      }
      // Not running (or sync is off there): don't hold Obsidian up.
      if (Date.now() - asked > (started ? MAX_WAIT_MS : APP_START_MS)) return;
      await sleep(250);
    }
  }

  /**
   * Waits while the app syncs this folder, then raises our flag. If both
   * raised theirs at once, the app gives way; we look again to be sure.
   */
  async takeTurn() {
    const start = Date.now();
    const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
    for (;;) {
      while (await this.appSyncing()) {
        if (Date.now() - start > MAX_WAIT_MS) return; // go anyway: a stuck app mustn't block Obsidian for good
        await sleep(1000);
      }
      await this.record({ syncing: true });
      if (!(await this.appSyncing())) return;
      await this.record({ syncing: false });
      if (Date.now() - start > MAX_WAIT_MS) return;
      await sleep(1000);
    }
  }

  /**
   * Wraps the sync plugin's syncRun, however a sync starts (its button, its
   * schedule, on save, or the apps): wait for the app's turn, record the
   * result. Remotely Sync says "finish" through updateSyncStatus; Remotely
   * Save calls updateLastSyncMsg.
   */
  watchSync() {
    const t = this.syncTarget();
    const rs = t && t.plugin;
    if (!rs || typeof rs.syncRun !== "function") {
      // The sync plugin may load after this plugin; try again shortly.
      if (!this.syncRetry) {
        this.syncRetry = window.setTimeout(() => {
          this.syncRetry = null;
          this.watchSync();
        }, 5000);
      }
      return;
    }
    if (this.unwatch) return;
    const self = this;
    const undo = [];
    const wrap = (name, make) => {
      const original = rs[name];
      if (typeof original !== "function") return;
      rs[name] = make(original);
      undo.push(() => {
        rs[name] = original;
      });
    };

    wrap("syncRun", (original) =>
      async function () {
        const args = arguments;
        const busy = rs.syncStatus && rs.syncStatus !== "idle";
        // Already running, or a dry run: nothing to wait for or record.
        if (busy || args[0] === "dry") return original.apply(this, args);
        // Another sync is already waiting for the app; it will run soon.
        if (self.waiting) return;
        self.waiting = true;
        try {
          await self.appFirst();
          await self.takeTurn();
        } finally {
          self.waiting = false;
        }
        self.result = null;
        await self.record({ syncing: true });
        let threw = false;
        try {
          return await original.apply(this, args);
        } catch (e) {
          threw = true;
          throw e;
        } finally {
          const ok = !threw && (t.id === "remotely-secure" ? self.result === "ok" : self.result !== "error");
          await self.record(ok ? { syncing: false, lastOk: Date.now() } : { syncing: false, lastError: Date.now() });
          self.afterSync();
        }
      }
    );
    // Remotely Sync: updateSyncStatus("finish") only after a good run.
    wrap("updateSyncStatus", (original) =>
      function (status) {
        if (status === "finish") self.result = "ok";
        return original.apply(this, arguments);
      }
    );
    // Remotely Save: updateLastSyncMsg(trigger, status, lastSuccessMillis, lastFailedMillis)
    wrap("updateLastSyncMsg", (original) =>
      function (trigger, state, ok, failed) {
        if (state === "not_syncing" && (ok || failed)) self.result = (ok || 0) >= (failed || 0) ? "ok" : "error";
        return original.apply(this, arguments);
      }
    );
    this.unwatch = () => undo.forEach((f) => f());
    this.register(this.unwatch);
  }

  /** Why Obsidian's sync can't take turns with the app, or null when it does. */
  turnsProblem() {
    const t = this.syncTarget();
    if (!t || this.unwatch) return null;
    return `The installed ${t.name} can't be hooked into, so Obsidian and the app may sync at the same time and make conflict copies. Update ${t.name}, or turn off one of the two syncs on this device.`;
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
    const t = this.syncTarget();
    if (!t) {
      new Notice("Install and set up the Remotely Sync plugin to sync from Vault Stickies.");
      return;
    }
    this.watchSync();
    const ok = this.app.commands.executeCommandById(`${t.id}:start-sync`);
    if (!ok) new Notice(`Couldn't start ${t.name}.`);
  }

  async record(change) {
    Object.assign(this.status, change);
    const path = this.flagPath(STATUS);
    if (!path) return;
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

  // Both apps handle vaultstickies://board, /new, /show and /open?note=<path in the Stickies folder>.
  launch(kind, file) {
    const q = kind === "open" && file ? `?note=${encodeURIComponent(this.notePath(file) || file.name)}` : "";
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

    const t = p.syncTarget();
    new Setting(containerEl)
      .setName("Sync from the apps")
      .setDesc(
        t
          ? `The Sync button in Vault Stickies runs ${t.name} here, and the apps show when the last sync finished.`
          : "Install the Remotely Sync plugin to use the Sync button in Vault Stickies."
      )
      .addButton((b) => b.setButtonText("Sync now").setDisabled(!t).onClick(() => p.syncNow()));

    const turns = new Setting(containerEl).setName("Vault Stickies syncs by itself");
    turns.setDesc("Checking…");
    p.appSync().then((f) => {
      if (!f) {
        turns.setDesc("No: on this device the app syncs through Obsidian.");
        return;
      }
      const when = f.last_ok ? `last synced ${new Date(f.last_ok).toLocaleString()}` : "not synced yet";
      p.watchSync();
      const problem = p.turnsProblem();
      const via = { s3: "S3", webdav: "WebDAV", peer: "your computer" }[f.backend] || f.backend || "a server";
      turns.setDesc(
        `Yes, with ${via} (${f.syncing ? "syncing now" : when}). ${problem || "Obsidian and the app take turns, so they don't sync at the same time."}`
      );
    });
  }
}
