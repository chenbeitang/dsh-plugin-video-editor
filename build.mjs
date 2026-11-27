/**
 * Generates client.js from src/core.js + src/ui.js + src/entry.js.
 *
 * The browser artifact must be a single file that calls
 * window.__ModuleLoader__.load({ id, factory }). Keeping the sources separate
 * lets the core be unit tested in Node without a browser shim.
 */
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL(".", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

function stripExports(source) {
  return source.replace(/^export\s+(function|const|class)\s/gm, "$1 ");
}

const core = stripExports(readFileSync(new URL("src/core.js", root), "utf8"));
const ui = stripExports(readFileSync(new URL("src/ui.js", root), "utf8"));
const entry = stripExports(readFileSync(new URL("src/entry.js", root), "utf8"));

const banner = `/*!
 * ${pkg.name} ${pkg.version} - generated file, do not edit.
 * Sources: src/core.js, src/ui.js, src/entry.js (build.mjs).
 */`;

const output = `${banner}
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    "use strict";
    const React = require("react");
    const h = React.createElement;

${core}

${ui}

${entry}

    return { inject: ["slots", "locale"], apply };
  },
});
`;

writeFileSync(new URL("client.js", root), output);
console.log(`client.js written (${output.length} bytes)`);
