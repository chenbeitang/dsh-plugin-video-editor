/**
 * Real-world smoke test: parses downloaded MP4 samples and validates remuxed
 * segments with mp4box.js. Skipped when test/fixtures or mp4box.js is absent.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { inspectMp4, buildSegment } from "../src/core.js";

const fixturesDir = new URL("./fixtures/", import.meta.url);
if (!existsSync(fixturesDir)) {
  console.log("skipped - no test/fixtures directory");
  process.exit(0);
}

const require = createRequire(import.meta.url);
let MP4Box;
try {
  MP4Box = require("./tools/node_modules/mp4box");
} catch {
  console.log("skipped - mp4box.js is not installed");
  process.exit(0);
}

function parseWithMp4Box(bytes) {
  const file = MP4Box.createFile();
  return new Promise((resolve, reject) => {
    file.onError = (module, message) => reject(new Error(`${module}: ${message}`));
    file.onReady = (info) => resolve(info);
    const copy = bytes.slice().buffer;
    copy.fileStart = 0;
    file.appendBuffer(copy);
    file.flush();
  });
}

let files = 0;
let segments = 0;

for (const name of readdirSync(fixturesDir).filter((entry) => entry.endsWith(".mp4"))) {
  const bytes = new Uint8Array(readFileSync(new URL(name, fixturesDir)));
  const inspected = inspectMp4(bytes);
  assert.equal(inspected.ok, true, `${name}: ${inspected.code} ${inspected.detail || ""}`);
  const info = inspected.info;
  assert.ok(info.duration > 0);
  assert.ok(info.hasVideo);

  const ranges = [
    [0, Math.min(1, info.duration)],
    [Math.max(0, info.duration * 0.2), Math.min(info.duration, info.duration * 0.2 + 1.5)],
    [Math.max(0, info.duration - 1), info.duration],
  ];

  for (const [start, end] of ranges) {
    const result = buildSegment(inspected.media, start, end);
    assert.equal(result.ok, true, `${name} ${start}-${end}: ${result.code} ${result.detail || ""}`);
    const parsed = inspectMp4(result.bytes);
    assert.equal(parsed.ok, true, `${name} ${start}-${end}: output does not parse`);

    const sourceHandlers = inspected.media.tracks.map((track) => track.handler).sort();
    const outputHandlers = parsed.media.tracks.map((track) => track.handler).sort();
    assert.deepEqual(outputHandlers, sourceHandlers, `${name}: output track kinds`);

    const mp4boxInfo = await parseWithMp4Box(result.bytes);
    assert.ok(
      Math.abs(mp4boxInfo.duration - Math.round((end - start) * 1000)) <= 5,
      `${name} ${start}-${end}: mp4box duration ${mp4boxInfo.duration}`,
    );
    const byHandler = new Map(mp4boxInfo.tracks.map((track) => [track.type === "video" ? "vide" : "soun", track]));
    for (const track of parsed.media.tracks) {
      const boxed = byHandler.get(track.handler);
      assert.ok(boxed, `${name}: mp4box lost ${track.handler} track`);
      assert.equal(boxed.nb_samples, track.samples.length, `${name}: ${track.handler} sample count`);
      assert.equal(boxed.timescale, track.timescale, `${name}: ${track.handler} timescale`);
    }

    const video = parsed.media.tracks.find((track) => track.handler === "vide");
    assert.equal(video.samples[0].sync, true, `${name}: first video sample must be a sync sample`);

    console.log(
      `ok - ${name} ${start.toFixed(2)}s..${end.toFixed(2)}s -> ${result.bytes.length} bytes, ` +
        parsed.media.tracks
          .map((track) => `${track.handler}:${track.samples.length}@${track.timescale}`)
          .join(", "),
    );
    segments += 1;
  }
  files += 1;
}

console.log(`real-file smoke test passed: ${files} files, ${segments} segments`);
