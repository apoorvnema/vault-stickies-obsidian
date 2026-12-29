// Which notes the plugin offers to open, and the link it sends for them.
const test = require("node:test");
const assert = require("node:assert");
const Module = require("node:module");

class TFile {
  constructor(path) {
    this.path = path;
    this.name = path.split("/").pop();
    this.extension = this.name.split(".").pop();
    this.parent = new TFolder(path.split("/").slice(0, -1).join("/") || "/");
  }
}
class TFolder {
  constructor(path) {
    this.path = path;
  }
  isRoot() {
    return this.path === "/";
  }
}
const fake = { Plugin: class {}, PluginSettingTab: class {}, Notice: class {}, Platform: {}, Setting: class {}, TFile, TFolder };
const load = Module._load;
Module._load = function (req, ...rest) {
  return req === "obsidian" ? fake : load.call(this, req, ...rest);
};
const opened = [];
global.window = { open: (u) => opened.push(u) };
const Bridge = require("../src/main.js");

function bridge(folder) {
  const b = new Bridge();
  b.settings = { folder };
  return b;
}

test("notes in project folders are opened by their path", () => {
  const b = bridge("Notes/Sticky");
  assert.strictEqual(b.notePath(new TFile("Notes/Sticky/Plan.md")), "Plan.md");
  assert.strictEqual(b.notePath(new TFile("Notes/Sticky/Work/Journal/2026-12-29.md")), "Work/Journal/2026-12-29.md");
  for (const p of ["Notes/Plan.md", "Notes/Sticky 2/Plan.md", "Notes/Sticky/Work/pic.png", "Notes/Sticky/a/b/c/d/e/f/g/h/Deep.md"])
    assert.strictEqual(b.notePath(new TFile(p)), null, p);
  assert.ok(!b.isManaged(null));

  b.launch("open", new TFile("Notes/Sticky/My Work/Plan é.md"));
  assert.strictEqual(opened.pop(), "vaultstickies://open?note=My%20Work%2FPlan%20%C3%A9.md");
});

test("a whole vault as Stickies folder has no projects", () => {
  const b = bridge("/");
  assert.strictEqual(b.notePath(new TFile("Plan.md")), "Plan.md");
  assert.strictEqual(b.notePath(new TFile("Work/Plan.md")), null);
});
