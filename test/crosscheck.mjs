/**
 * Cross-check our remuxed segments with mp4box.js (an unrelated MP4 parser).
 * Optional: skipped when test/tools/node_modules/mp4box is absent.
 */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { inspectMp4, buildSegment, buildMerged } from "../src/core.js";
import { makeFixture } from "./fixture.mjs";

const require = createRequire(import.meta.url);
let MP4Box;
try {
  MP4Box = require("./tools/node_modules/mp4box");
} catch {
  console.log("skipped - mp4box.js is not installed");
  process.exit(0);
}

const fixture = makeFixture();
const inspected = inspectMp4(fixture.bytes);
assert.equal(inspected.ok, true);

function parseWithMp4Box(bytes) {
  const file = MP4Box.createFile();
  return new Promise((resolve, reject) => {
    file.onError = (module, message) => reject(new Error(`${module}: ${message}`));
    file.onReady = (info) => resolve({ file, info });
    const copy = bytes.slice().buffer;
    copy.fileStart = 0;
    file.appendBuffer(copy);
    file.flush();
  });
}

function trackSummary(info) {
  return info.tracks.map((track) => ({
    id: track.id,
    codec: track.codec,
    type: track.type,
    timescale: track.timescale,
    nbSamples: track.nb_samples,
    duration: track.duration,
    movieDuration: track.movie_duration,
  }));
}

const source = await parseWithMp4Box(fixture.bytes);
console.log("source tracks:", trackSummary(source.info));

const cases = [
  [0, 10],
  [3.1, 7.4],
  [5, 7],
  [9.9, 10],
  [0.5, 1.5],
];

for (const [start, end] of cases) {
  const result = buildSegment(inspected.media, start, end);
  assert.equal(result.ok, true, result.code);
  const parsed = await parseWithMp4Box(result.bytes);
  const summary = trackSummary(parsed.info);
  const expectedMs = Math.round((end - start) * 1000);
  assert.ok(
    Math.abs(parsed.info.duration - expectedMs) <= 2,
    `mp4box duration ${parsed.info.duration} != ${expectedMs} for ${start}-${end}`,
  );
  const video = summary.find((track) => track.type === "video");
  assert.ok(video, "mp4box sees no video track");
  assert.ok(video.nbSamples > 0, "mp4box sees no video samples");
  console.log(`ok - ${start}s..${end}s -> duration ${parsed.info.duration}ms, video ${video.nbSamples} samples, codec ${video.codec}`);
}

// Merged output: two ranges in one file, still parseable by mp4box.
{
  const ranges = [
    { start: 3.1, end: 4.2 },
    { start: 6.0, end: 7.0 },
  ];
  const merged = buildMerged(inspected.media, ranges);
  assert.equal(merged.ok, true, merged.code);
  const parsed = await parseWithMp4Box(merged.bytes);
  const summary = trackSummary(parsed.info);
  assert.ok(Math.abs(parsed.info.duration - 2100) <= 2, `mp4box merged duration ${parsed.info.duration}`);
  const ours = inspectMp4(merged.bytes);
  assert.equal(ours.ok, true);
  for (const track of ours.media.tracks) {
    const boxed = summary.find((entry) => entry.type === (track.handler === "vide" ? "video" : "audio"));
    assert.ok(boxed, "mp4box lost a merged track");
    assert.equal(boxed.nbSamples, track.samples.length, "mp4box merged sample count");
  }
  console.log(
    `ok - merged ${ranges.length} ranges -> duration ${parsed.info.duration}ms, tracks ${summary.map((track) => `${track.type}:${track.nbSamples}`).join(", ")}`,
  );
}

console.log("mp4box.js cross-check passed");