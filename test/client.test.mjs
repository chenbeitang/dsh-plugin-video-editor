/**
 * Integration test for the generated client bundle: loads it with a stubbed
 * module loader and exercises apply() with a stub Cordis context. No DOM
 * rendering is involved (only a fake document for the stylesheet effect), so
 * this validates the module contract and the slot/locale/style registrations.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../client.js", import.meta.url), "utf8");

const React = {
  Fragment: "Fragment",
  createElement(type, props, ...children) {
    return { type, props: props || {}, children };
  },
  useState: () => [0, () => {}],
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
};

let loaded = null;
const styles = [];

function createFakeElement(tagName) {
  return {
    tagName: tagName.toUpperCase(),
    textContent: "",
    attributes: {},
    removed: false,
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    remove() {
      this.removed = true;
      const index = styles.indexOf(this);
      if (index >= 0) styles.splice(index, 1);
    },
  };
}

const fakeDocument = {
  head: {
    appendChild(element) {
      styles.push(element);
      return element;
    },
  },
  createElement: createFakeElement,
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
};

const sandbox = {
  console,
  URL,
  Blob,
  setTimeout,
  clearTimeout,
  requestAnimationFrame: (callback) => setTimeout(callback, 16),
  cancelAnimationFrame: (handle) => clearTimeout(handle),
  window: {
    __ModuleLoader__: {
      load(entry) {
        loaded = entry;
      },
    },
    addEventListener() {},
    removeEventListener() {},
  },
  document: fakeDocument,
};
sandbox.window.document = fakeDocument;
vm.createContext(sandbox);
vm.runInContext(source, sandbox);

assert.ok(loaded, "client.js must call window.__ModuleLoader__.load");
assert.equal(loaded.id, "@local/mp4-workbench");
assert.equal(typeof loaded.factory, "function");

const moduleExports = loaded.factory((name) => {
  assert.equal(name, "react");
  return React;
});
assert.equal(Array.from(moduleExports.inject).sort().join(","), "locale,slots");
assert.equal(typeof moduleExports.apply, "function");

const effectDisposers = [];
const localeRegistrations = [];
const injectedSlots = [];
const registrations = [];
const registeredComponents = new Map();

const ctx = {
  effect(callback) {
    const disposer = callback();
    effectDisposers.push(disposer);
    return () => {};
  },
  locale: {
    register(ns, dicts) {
      localeRegistrations.push({ ns, dicts });
      return () => {};
    },
    bind(ns) {
      const entry = localeRegistrations.find((item) => item.ns === ns);
      assert.ok(entry, `bind(${ns}) before register`);
      return (key) => {
        const active = entry.dicts.zh || entry.dicts.en || {};
        return Object.prototype.hasOwnProperty.call(active, key) ? active[key] : key;
      };
    },
  },
  slots: {
    inject(slotKey, callback) {
      injectedSlots.push(slotKey);
      const result = callback();
      assert.equal(typeof result, "function", `inject(${slotKey}) must return a disposer`);
      return () => {};
    },
    register(descriptor, component) {
      assert.ok(descriptor && descriptor.name, "registration needs a slot name");
      assert.ok(descriptor.id || descriptor.key, "registration needs an id or key");
      registrations.push(descriptor);
      registeredComponents.set(descriptor.name, component);
      return () => {};
    },
  },
};

moduleExports.apply(ctx);

assert.equal(localeRegistrations.length, 1);
const dictionary = localeRegistrations[0];
assert.equal(dictionary.ns, "mp4.workbench");
assert.ok(dictionary.dicts.zh && dictionary.dicts.en, "both locales are registered");
assert.ok(dictionary.dicts.zh.title && dictionary.dicts.en.title);

assert.equal(styles.length, 1, "one stylesheet is appended");
const styleElement = styles[0];
assert.equal(styleElement.tagName, "STYLE");
assert.equal(styleElement.attributes["data-plugin"], "@local/mp4-workbench");
assert.ok(styleElement.textContent.includes(".mp4w-panel"), "stylesheet contains plugin CSS");
assert.ok(styleElement.textContent.includes("--dsw-alias-brand-primary"), "stylesheet uses theme tokens");
assert.ok(!/dsh-client-ui-primitives/.test(styleElement.textContent), "no primitive package markup");

assert.equal(Array.from(injectedSlots).sort().join(","), "main,sidebar.panellist");

const panellist = registrations.find((entry) => entry.name === "sidebar.panellist");
assert.ok(panellist, "sidebar panel entry registered");
assert.equal(panellist.id, "mp4-workbench");
assert.equal(typeof panellist.label, "function");
assert.equal(panellist.label(), "快剪辑");
assert.equal(panellist.order, 35);

const mainPanel = registrations.find((entry) => entry.name === "main");
assert.ok(mainPanel, "main panel registered");
assert.equal(mainPanel.key, "mp4-workbench");

assert.equal(typeof registeredComponents.get("sidebar.panellist"), "function");
assert.equal(typeof registeredComponents.get("main"), "function");
assert.notEqual(registeredComponents.get("sidebar.panellist"), registeredComponents.get("main"));

assert.equal(effectDisposers.length, 2);
for (const disposer of effectDisposers) assert.equal(typeof disposer, "function");

// The stylesheet effect must clean up its element when the plugin unloads.
effectDisposers[1]();
assert.equal(styles.length, 0, "stylesheet removed on dispose");

// Re-running apply (plugin reload) must not throw.
moduleExports.apply(ctx);
assert.equal(localeRegistrations.length, 2);
assert.equal(styles.length, 1, "reload appends the stylesheet again");

console.log("client bundle integration test passed");
