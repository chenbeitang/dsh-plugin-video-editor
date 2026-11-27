/** Checks that every literal t("…") key exists in both locale dictionaries. */
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../src/ui.js", import.meta.url), "utf8");
const entry = readFileSync(new URL("../src/entry.js", import.meta.url), "utf8");

const used = new Set();
for (const match of ui.matchAll(/\bt\("([^"]+)"\)/g)) used.add(match[1]);
for (const match of ui.matchAll(/\bt\(`([^`]+)`\)/g)) used.add(match[1]);
used.add("open");

function dictBlock(name) {
  const start = entry.indexOf(`${name}: {`);
  if (start < 0) throw new Error(`missing ${name} dictionary`);
  const end = entry.indexOf("\n  },", start);
  const block = entry.slice(start, end);
  const keys = new Set();
  for (const match of block.matchAll(/^\s{4}"?([a-zA-Z0-9._-]+)"?:\s/gm)) keys.add(match[1]);
  return keys;
}

const zh = dictBlock("zh");
const en = dictBlock("en");

const problems = [];
for (const key of used) {
  if (!zh.has(key)) problems.push(`zh missing: ${key}`);
  if (!en.has(key)) problems.push(`en missing: ${key}`);
}
for (const key of zh) if (!en.has(key)) problems.push(`en missing (zh has): ${key}`);
for (const key of en) if (!zh.has(key)) problems.push(`zh missing (en has): ${key}`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`locale check passed: ${used.size} used keys, ${zh.size} zh / ${en.size} en entries`);
