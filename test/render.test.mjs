/**
 * Component smoke test with a real React renderer: mounts the sidebar icon and
 * the main panel, imports a fixture MP4 through the file input, adds a segment,
 * and verifies that panel state survives a switch away and back.
 *
 * Uses a fake document/window only for the effects' environment calls.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { makeFixture } from "./fixture.mjs";

const require = createRequire(import.meta.url);
const React = require("./tools/node_modules/react");
const TestRenderer = require("./tools/node_modules/react-test-renderer");

const source = readFileSync(new URL("../client.js", import.meta.url), "utf8");

const appendedStyles = [];
function fakeElement(tagName) {
  return {
    tagName: tagName.toUpperCase(),
    textContent: "",
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    remove() {
      const index = appendedStyles.indexOf(this);
      if (index >= 0) appendedStyles.splice(index, 1);
    },
  };
}
const fakeDocument = {
  head: { appendChild: (element) => appendedStyles.push(element) },
  createElement: fakeElement,
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
};

let loaded = null;
const windowListeners = new Map();
const sandbox = {
  console,
  URL: {
    createObjectURL: () => "blob:mock",
    revokeObjectURL: () => {},
  },
  Blob: class {
    constructor(parts, options) {
      this.parts = parts;
      this.options = options;
    }
  },
  setTimeout,
  clearTimeout,
  requestAnimationFrame: (callback) => setTimeout(callback, 16),
  cancelAnimationFrame: (handle) => clearTimeout(handle),
  document: fakeDocument,
  window: {
    __ModuleLoader__: {
      load(entry) {
        loaded = entry;
      },
    },
    addEventListener(type, handler) {
      windowListeners.set(type, handler);
    },
    removeEventListener(type) {
      windowListeners.delete(type);
    },
  },
};
sandbox.window.document = fakeDocument;
vm.createContext(sandbox);
vm.runInContext(source, sandbox);

const registrations = [];
const dictionaries = {};
const ctx = {
  effect(callback) {
    const result = callback();
    return typeof result === "function" ? result : () => {};
  },
  locale: {
    register(ns, dicts) {
      Object.assign(dictionaries, dicts);
      return () => {};
    },
    bind() {
      return (key) => (dictionaries.zh && dictionaries.zh[key]) || key;
    },
    subscribe() {
      return () => {};
    },
    getSnapshot() {
      return { revision: 0 };
    },
  },
  slots: {
    inject(key, callback) {
      callback();
    },
    register(descriptor, component) {
      registrations.push({ descriptor, component });
      return () => {};
    },
  },
};

const moduleExports = loaded.factory((name) => (name === "react" ? React : require(name)));
moduleExports.apply(ctx);

const panelIcon = registrations.find((entry) => entry.descriptor.name === "sidebar.panellist").component;
const workbench = registrations.find((entry) => entry.descriptor.name === "main").component;

const iconRenderer = TestRenderer.create(React.createElement(panelIcon, { size: 16, active: false }));
const iconNode = iconRenderer.root.findByType("svg");
assert.equal(iconNode.props.width, 16);
assert.equal(iconNode.props.height, 16);
assert.ok(iconNode.props.strokeWidth <= 1.5, "sidebar icon uses a thin stroke like host icons");

const fixture = makeFixture();
const fakeFile = {
  name: "clip.mp4",
  type: "video/mp4",
  size: fixture.bytes.length,
  async arrayBuffer() {
    return fixture.bytes.slice().buffer;
  },
};

let renderer = null;
await TestRenderer.act(async () => {
  renderer = TestRenderer.create(React.createElement(workbench));
});

assert.ok(renderer.root.findByProps({ className: "mp4w-panel" }), "panel root renders");
assert.equal(renderer.root.findAllByProps({ role: "dialog" }).length, 0, "the workbench is a panel, not a dialog");
const emptyText = JSON.stringify(renderer.toJSON());
assert.ok(emptyText.includes("把 MP4 拖到这里"), "empty state is rendered");
assert.ok(emptyText.includes("选择 MP4 文件"), "file call to action is rendered");

const fileInput = renderer.root.findByType("input");
assert.equal(fileInput.props.type, "file");
await TestRenderer.act(async () => {
  fileInput.props.onChange({ target: { files: [fakeFile], value: "" } });
  await new Promise((resolve) => setTimeout(resolve, 40));
});

const video = renderer.root.findByProps({ className: "mp4w-video__el" });
assert.equal(video.props.src, "blob:mock");
assert.ok(renderer.root.findByProps({ className: "mp4w-timeline" }), "timeline renders after import");
const metaText = JSON.stringify(renderer.toJSON());
assert.ok(metaText.includes("640×360"), "metadata chips render");

const addButton = renderer.root
  .findAllByType("button")
  .find((node) => node.props.title === "把当前选区加入片段列表");
assert.ok(addButton, "add-segment button exists");
TestRenderer.act(() => addButton.props.onClick());
assert.ok(renderer.root.findByProps({ className: "mp4w-seg" }), "segment row renders");
const mergeButton = renderer.root
  .findAllByType("button")
  .find((node) => typeof node.props.title === "string" && node.props.title.includes("合并"));
assert.ok(mergeButton, "merge-export button is available once a segment exists");

// Switching to another sidebar panel unmounts this one; coming back must keep the work.
TestRenderer.act(() => renderer.unmount());
await TestRenderer.act(async () => {
  renderer = TestRenderer.create(React.createElement(workbench));
});
assert.ok(renderer.root.findByProps({ className: "mp4w-video__el" }), "video restored after remount");
assert.ok(renderer.root.findByProps({ className: "mp4w-seg" }), "segment list restored after remount");

console.log("component smoke test passed (sidebar icon + main panel + import + remount)");
