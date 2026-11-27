import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inspectMp4, buildSegment } from "../src/core.js";
const require = createRequire(import.meta.url);
const MP4Box = require("./tools/node_modules/mp4box");

function parse(bytes) {
  const file = MP4Box.createFile();
  return new Promise((resolve, reject) => {
    file.onError = (m, s) => reject(new Error(m + " " + s));
    file.onReady = (info) => resolve({ file, info });
    const ab = bytes.slice().buffer; ab.fileStart = 0; file.appendBuffer(ab); file.flush();
  });
}

let failures = 0;
for (const name of ["flower.mp4", "sample_640x360.mp4"]) {
  const bytes = new Uint8Array(readFileSync("./test/fixtures/" + name));
  const inspected = inspectMp4(bytes);
  for (const [start, end] of [[0.8, 2.3], [0, 1], [Math.max(0, inspected.info.duration - 1.2), inspected.info.duration]]) {
    const r = buildSegment(inspected.media, start, end);
    const { file, info } = await parse(r.bytes);
    console.log(`${name} cut ${start.toFixed(2)}..${end.toFixed(2)} (${(end-start).toFixed(3)}s)`);
    for (const track of info.tracks) {
      const samples = file.getTrackSamplesInfo(track.id).sort((a, b) => a.cts - b.cts);
      const edit = track.edits && track.edits[0];
      const editTime = edit && typeof edit.media_time === "number" ? edit.media_time : 0;
      const firstPresented = samples.find((s) => s.cts >= editTime);
      const firstRel = firstPresented ? (firstPresented.cts - editTime) / firstPresented.timescale : NaN;
      const lastPresented = samples.filter((s) => s.cts < editTime + Math.round((end-start)*1000) * 0 + 1e15).slice(-1)[0];
      const lastRel = (lastPresented.cts + lastPresented.duration - editTime) / lastPresented.timescale;
      const ok = firstRel >= 0 && firstRel < 0.06 && lastRel >= (end-start) - 0.11;
      if (!ok) failures++;
      console.log(`  ${ok ? "ok " : "BAD"} ${track.type}: edit=${editTime} first presented=${firstRel.toFixed(3)}s last end=${lastRel.toFixed(3)}s samples=${samples.length}`);
    }
  }
}
console.log(failures ? `${failures} timing problems` : "timing check passed");
process.exit(failures ? 1 : 0);
