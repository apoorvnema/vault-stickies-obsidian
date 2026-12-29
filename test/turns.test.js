// Runs the bridge's sync wrapper against a fake Obsidian and a fake
// Remotely Sync, to check that it takes turns with the app.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");

class Plugin {}
class PluginSettingTab {}
const platform = { isMobile: true }; // most tests: no "app goes first"
const fake = { Plugin, PluginSettingTab, Notice: class {}, Platform: platform, Setting: class {}, TFile: class {}, TFolder: class {} };
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === "obsidian" ? fake : load.call(this, req, ...rest);
};
global.window = { setTimeout, clearTimeout, setInterval, open() {} };
const Bridge = require("../src/main.js");

function setup(pluginId = "remotely-secure") {
  const files = new Map();
  const adapter = {
    exists: async (p) => files.has(p),
    read: async (p) => files.get(p),
    write: async (p, t) => void files.set(p, t),
  };
  const log = [];
  const rs = {
    syncStatus: "idle",
    async syncRun(trigger) {
      log.push(["run", trigger, files.get("Sticky/.stickies-sync.json")]);
      this.updateSyncStatus("syncing");
      await new Promise((r) => setTimeout(r, 20));
      if (trigger !== "fail") this.updateSyncStatus("finish");
      this.updateSyncStatus("idle");
    },
    updateSyncStatus(s) {
      this.syncStatus = s;
    },
  };
  const b = new Bridge();
  b.app = { vault: { adapter, getName: () => "V" }, plugins: { plugins: { [pluginId]: rs } } };
  b.settings = { folder: "Sticky" };
  b.status = { syncing: false, lastOk: null, lastError: null };
  b.register = () => {};
  b.afterSync = () => {};
  b.watchSync();
  const status = () => JSON.parse(files.get("Sticky/.stickies-sync.json"));
  const app = (syncing, updated = Date.now()) =>
    files.set("Sticky/.stickies-app-sync.json", JSON.stringify({ app: "Vault Stickies", enabled: true, backend: "s3", syncing, updated }));
  return { b, rs, files, log, status, app };
}

test("records a good run", async () => {
  const { rs, log, status } = setup();
  await rs.syncRun("manual");
  assert.strictEqual(log.length, 1);
  assert.strictEqual(JSON.parse(log[0][2]).syncing, true, "flag is up while Obsidian syncs");
  const s = status();
  assert.strictEqual(s.syncing, false);
  assert.ok(s.last_ok > 0);
});

test("records a failed run", async () => {
  const { rs, status } = setup();
  await rs.syncRun("fail");
  assert.ok(status().last_error > 0);
  assert.strictEqual(status().last_ok, null);
});

test("waits while the app syncs", async () => {
  const { rs, log, app } = setup();
  app(true);
  const t0 = Date.now();
  setTimeout(() => app(false), 1200);
  const second = rs.syncRun("auto"); // while waiting, another trigger is dropped
  await rs.syncRun("auto");
  await second;
  assert.ok(Date.now() - t0 >= 1150, "waited for the app");
  assert.strictEqual(log.length, 1, "only one run");
});

test("ignores a stale or disabled app flag", async () => {
  const { rs, log, app, files } = setup();
  app(true, Date.now() - 4 * 60 * 1000);
  await rs.syncRun("manual");
  files.set("Sticky/.stickies-app-sync.json", JSON.stringify({ enabled: false, syncing: true, updated: Date.now() }));
  await rs.syncRun("manual");
  assert.strictEqual(log.length, 2);
});

test("Remotely Save is still supported", async () => {
  const { b, rs } = setup("remotely-save");
  assert.strictEqual(b.syncTarget().name, "Remotely Save");
  await rs.syncRun("manual");
  assert.ok(b.status.lastOk > 0);
});

test("says when the sync plugin can't be hooked into", () => {
  const { b, rs } = setup();
  assert.strictEqual(b.turnsProblem(), null);
  b.unwatch();
  b.unwatch = null;
  delete rs.syncRun;
  b.watchSync();
  clearTimeout(b.syncRetry);
  assert.match(b.turnsProblem(), /Remotely Sync can't be hooked into/);
  b.app.plugins.plugins = {};
  assert.strictEqual(b.turnsProblem(), null, "no sync plugin, nothing to take turns with");
});

test("desktop: the app syncs first, then Obsidian", async () => {
  platform.isMobile = false;
  try {
    const { rs, log, app, files } = setup();
    app(false, Date.now() - 60000);
    // A fake desktop app: answers the request by syncing for 300 ms.
    const order = [];
    const timer = setInterval(() => {
      if (files.has("Sticky/.stickies-app-sync-request.json")) {
        files.delete("Sticky/.stickies-app-sync-request.json");
        order.push("app");
        app(true);
        setTimeout(() => app(false), 300);
      }
    }, 20);
    await rs.syncRun("auto");
    clearInterval(timer);
    order.push(...log.map(() => "obsidian"));
    assert.deepStrictEqual(order, ["app", "obsidian"]);

    // App not running: Obsidian goes on after a few seconds.
    const t0 = Date.now();
    await rs.syncRun("auto");
    assert.ok(Date.now() - t0 >= 4900 && Date.now() - t0 < 8000);
    assert.strictEqual(log.length, 2);
  } finally {
    platform.isMobile = true;
  }
});
