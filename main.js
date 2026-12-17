// Vault Stickies Bridge: connects Obsidian to the Vault Stickies app.
// - Desktop: ribbon button, commands and menu items launch the app
//   (vault-stickies.exe --board | --new | --show-stickies | --open <note>).
// - Mobile: the same actions open vaultstickies:// links for the Android app.
// - Everywhere: the folder the app manages gets a "Stickies" badge.
// The app leaves a `.stickies.json` marker in its notes folder; that is how
// the folder and the app's location are found.
const { Plugin, Notice, Platform, PluginSettingTab, Setting, TFile, TFolder } = require("obsidian");

const MARKER = ".stickies.json";
const DEFAULTS = { folder: "", exe: "", autoDetect: true };

module.exports = class StickiesBridge extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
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
    this.app.workspace.onLayoutReady(() => this.detect(false));
  }

  // ------------------------------------------------------------ folder

  /** Looks for the app's marker file in every vault folder. */
  async detect(verbose) {
    if (!this.settings.autoDetect) {
      this.paint();
      if (verbose) new Notice("Automatic detection is off; using the folder from settings.");
      return;
    }
    const adapter = this.app.vault.adapter;
    const folders = this.app.vault.getAllLoadedFiles().filter((f) => f instanceof TFolder);
    let found = null;
    let marker = null;
    for (const f of folders) {
      const p = f.isRoot() ? MARKER : `${f.path}/${MARKER}`;
      try {
        if (await adapter.exists(p)) {
          found = f.isRoot() ? "/" : f.path;
          try {
            marker = JSON.parse(await adapter.read(p));
          } catch (_) {}
          break;
        }
      } catch (_) {}
    }
    // On a phone the marker may not have synced: keep the last known folder.
    if (found) {
      this.settings.folder = found;
      if (marker && marker.exe) this.settings.exe = marker.exe;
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

  // ------------------------------------------------------------ launching

  launch(kind, file) {
    if (Platform.isMobile) return this.launchMobile(kind, file);
    const exe = this.settings.exe;
    let fs;
    let cp;
    try {
      fs = require("fs");
      cp = require("child_process");
    } catch (_) {
      new Notice("Launching apps isn't available here.");
      return;
    }
    if (!exe || !fs.existsSync(exe)) {
      new Notice("Vault Stickies wasn't found. Install it from github.com/apoorvnema/vault-stickies/releases and start it once (it tells Obsidian where it is), or set its path in this plugin's settings.", 8000);
      return;
    }
    const args = {
      board: ["--board"],
      new: ["--new"],
      show: ["--show-stickies"],
      open: ["--open", file ? file.name : ""],
    }[kind];
    try {
      const child = cp.spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
      child.on("error", (e) => new Notice(`Couldn't start Vault Stickies: ${e.message}`));
      child.unref();
    } catch (e) {
      new Notice(`Couldn't start Vault Stickies: ${e.message}`);
    }
  }

  // The Android app handles vaultstickies://board, /new, /show and /open?note=<file name>.
  launchMobile(kind, file) {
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

    if (!Platform.isMobile) {
      new Setting(containerEl)
        .setName("App location")
        .setDesc("Path to vault-stickies.exe. Filled in automatically once the app has run.")
        .addText((t) =>
          t.setValue(p.settings.exe).onChange(async (v) => {
            p.settings.exe = v.trim();
            await p.saveData(p.settings);
          })
        );
    }
  }
}
