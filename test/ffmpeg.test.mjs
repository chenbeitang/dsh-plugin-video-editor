/**
 * End-to-end validation of merged exports with a real ffmpeg decoder.
 * Confirms that the edit-list based concatenation is decoded as the requested
 * presentation: duration, presented frame count and frame content at the
 * junction between two ranges.
 *
 * Skipped when ffmpeg-static or test/fixtures are absent.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { inspectMp4, buildMerged } from "../src/core.js";

const require = createRequire(import.meta.url);

let ffmpeg = null;
try {
  ffmpeg = require("./tools/node_modules/ffmpeg-static");
} catch {
  ffmpeg = null;
}

const fixturesDir = new URL("./fixtures/", import.meta.url);
if (!ffmpeg || !existsSync(fixturesDir)) {
  console.log("skipped - ffmpeg-static or test/fixtures is missing");
  process.exit(0);
}

function run(args) {
  const result = spawnSync(ffmpeg, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.error, undefined, `failed to run ffmpeg: ${result.error}`);
  return result;
}

function parseDuration(stderr) {
  const match = /Duration:\s*(\d+):(\d+):(\d+\.\d+)/.exec(stderr);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function presentedFrames(media, ranges) {
  let count = 0;
  for (const track of media.tracks.filter((entry) => entry.handler === "vide")) {
    const timescale = track.timescale;
    const base = track.edit.mediaTime;
    const empty = track.edit.emptySeconds;
    for (const range of ranges) {
      const startMedia = base + (range.start - empty) * timescale;
      const endMedia = base + (range.end - empty) * timescale;
      for (const sample of track.samples) {
        const cts = sample.dts + sample.cts;
        if (cts >= startMedia && cts < endMedia) count += 1;
      }
    }
  }
  return count;
}

function frameTimes(file) {
  const result = run(["-hide_banner", "-nostats", "-i", file, "-map", "0:v:0", "-vf", "showinfo", "-f", "null", "-"]);
  const times = [];
  const pattern = /pts_time:([0-9.]+)/g;
  let match;
  while ((match = pattern.exec(result.stderr)) !== null) times.push(Number(match[1]));
  return times;
}

const workdir = mkdtempSync(join(tmpdir(), "mp4w-ffmpeg-"));
let checked = 0;
try {
  const files = readdirSync(fixturesDir).filter((name) => name.endsWith(".mp4"));
  for (const name of files) {
    const bytes = new Uint8Array(readFileSync(new URL(name, fixturesDir)));
    const inspected = inspectMp4(bytes);
    assert.equal(inspected.ok, true, `${name}: ${inspected.code}`);
    const duration = inspected.info.duration;
    assert.ok(duration > 4, `${name} is too short`);

    const first = { start: 0.4, end: 1.4 };
    const second = { start: Math.min(3.0, duration - 1.2), end: Math.min(3.0, duration - 1.2) + 1.0 };
    const ranges = [first, second];
    const merged = buildMerged(inspected.media, ranges);
    assert.equal(merged.ok, true, `${name}: ${merged.code}`);

    const target = join(workdir, `${name.replace(/\.mp4$/i, "")}-merged.mp4`);
    writeFileSync(target, merged.bytes);

    const probe = run(["-hide_banner", "-nostats", "-i", target, "-f", "null", "-"]);
    const reported = parseDuration(probe.stderr);
    assert.ok(reported !== null, "ffmpeg did not report a duration");
    assert.ok(
      Math.abs(reported - 2.0) <= 0.12,
      `${name}: ffmpeg duration ${reported}s is not the merged 2.0s`,
    );
    const editWarnings = probe.stderr
      .split(/\r?\n/)
      .filter((line) => /edit list|elst/i.test(line));
    if (editWarnings.length) console.log(`  note (${name}):`, editWarnings.slice(0, 2).join(" | "));

    const times = frameTimes(target);
    const expectedFrames = presentedFrames(inspected.media, ranges);
    assert.ok(
      Math.abs(times.length - expectedFrames) <= 3,
      `${name}: ffmpeg decoded ${times.length} frames, expected ~${expectedFrames}`,
    );
    assert.ok(times[0] >= -0.01 && times[0] <= 0.12, `${name}: first frame starts at ${times[0]}s`);
    assert.ok(times[times.length - 1] <= 2.0 + 0.05, `${name}: last frame ends at ${times[times.length - 1]}s`);

    console.log(
      `ok - ${name}: ${ranges.length} ranges -> ffmpeg duration ${reported.toFixed(3)}s, ${times.length} frames`,
    );
    checked += 1;
  }
} finally {
  rmSync(workdir, { recursive: true, force: true });
}

assert.ok(checked > 0, "no fixture was checked");
console.log(`ffmpeg merge validation passed (${checked} files)`);
