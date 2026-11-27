import assert from "node:assert/strict";
import { inspectMp4, buildSegment, buildMerged, formatTimecode, describeCodec } from "../src/core.js";
import { makeFixture } from "./fixture.mjs";

/* ------------------------------------------------------------------ *
 * Small independent box reader for output validation
 * ------------------------------------------------------------------ */

function readU32(bytes, offset) {
  return (((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0);
}

function readI32(bytes, offset) {
  return (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
}

function readU64(bytes, offset) {
  return readU32(bytes, offset) * 4294967296 + readU32(bytes, offset + 4);
}

function readI64(bytes, offset) {
  return readI32(bytes, offset) * 4294967296 + readU32(bytes, offset + 4);
}

function fourcc(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function readBoxes(bytes, start, end) {
  const list = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readU32(bytes, offset);
    const type = fourcc(bytes, offset + 4);
    let header = 8;
    if (size === 1) {
      size = readU64(bytes, offset + 8);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    assert.ok(size >= header, `box ${type} size ${size} at ${offset}`);
    assert.ok(offset + size <= end, `box ${type} overflows its parent at ${offset}`);
    list.push({ type, start: offset, body: offset + header, end: offset + size, header, size });
    offset += size;
  }
  assert.equal(offset, end, "unexpected trailing bytes in container");
  return list;
}

function child(bytes, parentBox, type) {
  const list = readBoxes(bytes, parentBox.body, parentBox.end);
  return list.find((box) => box.type === type) || null;
}

function children(bytes, parentBox, type) {
  return readBoxes(bytes, parentBox.body, parentBox.end).filter((box) => box.type === type);
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex"]);

function walkBoxes(bytes, start, end, visit) {
  const list = readBoxes(bytes, start, end);
  for (const box of list) {
    visit(box);
    if (CONTAINERS.has(box.type)) walkBoxes(bytes, box.body, box.end, visit);
  }
  return list;
}

function parseOutput(bytes) {
  const top = walkBoxes(bytes, 0, bytes.length, () => {});
  const moov = top.find((box) => box.type === "moov");
  assert.ok(moov, "output has no moov");
  const mdat = top.find((box) => box.type === "mdat");
  assert.ok(mdat, "output has no mdat");

  const mvhd = child(bytes, moov, "mvhd");
  const mvhdVersion = bytes[mvhd.body];
  const result = {
    movieTimescale: mvhdVersion === 1 ? readU32(bytes, mvhd.body + 20) : readU32(bytes, mvhd.body + 12),
    movieDuration: mvhdVersion === 1 ? readU64(bytes, mvhd.body + 24) : readU32(bytes, mvhd.body + 16),
    mdatPayloadStart: mdat.body,
    mdatPayloadLength: mdat.end - mdat.body,
    tracks: [],
  };

  for (const trak of children(bytes, moov, "trak")) {
    const tkhd = child(bytes, trak, "tkhd");
    const tkhdVersion = bytes[tkhd.body];
    const mdia = child(bytes, trak, "mdia");
    const mdhd = child(bytes, mdia, "mdhd");
    const mdhdVersion = bytes[mdhd.body];
    const hdlr = child(bytes, mdia, "hdlr");
    const minf = child(bytes, mdia, "minf");
    const stbl = child(bytes, minf, "stbl");
    const stsz = child(bytes, stbl, "stsz");
    const stco = child(bytes, stbl, "stco") || child(bytes, stbl, "co64");
    const stts = child(bytes, stbl, "stts");
    const stss = child(bytes, stbl, "stss");
    const edts = child(bytes, trak, "edts");
    const elst = edts ? child(bytes, edts, "elst") : null;

    const track = {
      handler: fourcc(bytes, hdlr.body + 8),
      tkhdDuration: tkhdVersion === 1 ? readU64(bytes, tkhd.body + 28) : readU32(bytes, tkhd.body + 20),
      mdhdDuration: mdhdVersion === 1 ? readU64(bytes, mdhd.body + 24) : readU32(bytes, mdhd.body + 16),
      sampleCount: readU32(bytes, stsz.body + 8),
      sampleSizes: [],
      chunkOffsets: [],
      syncCount: stss ? readU32(bytes, stss.body + 4) : null,
      elst: null,
    };
    const sizeOffset = stsz.body + 12;
    for (let i = 0; i < track.sampleCount; i += 1) {
      track.sampleSizes.push(readU32(bytes, sizeOffset + i * 4));
    }
    const chunkCount = readU32(bytes, stco.body + 4);
    for (let i = 0; i < chunkCount; i += 1) {
      track.chunkOffsets.push(
        stco.type === "co64" ? readU64(bytes, stco.body + 8 + i * 8) : readU32(bytes, stco.body + 8 + i * 4),
      );
    }
    if (elst) {
      const version = bytes[elst.body];
      const count = readU32(bytes, elst.body + 4);
      track.elstEntries = [];
      let offset = elst.body + 8;
      for (let i = 0; i < count; i += 1) {
        track.elstEntries.push({
          durationMs: version === 1 ? readU64(bytes, offset) : readU32(bytes, offset),
          mediaTime: version === 1 ? readI64(bytes, offset + 8) : readI32(bytes, offset + 4),
        });
        offset += version === 1 ? 20 : 12;
      }
    } else {
      track.elstEntries = null;
    }
    const durationEntries = readU32(bytes, stts.body + 4);
    track.stts = [];
    for (let i = 0; i < durationEntries; i += 1) {
      track.stts.push({
        count: readU32(bytes, stts.body + 8 + i * 8),
        delta: readU32(bytes, stts.body + 12 + i * 8),
      });
    }
    result.tracks.push(track);
  }
  return result;
}

function expectedSelection(samples, startSec, endSec, timescale, isVideo) {
  const start = Math.round(startSec * timescale);
  const end = Math.round(endSec * timescale);
  let first = 0;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (samples[i].dts <= start) {
      first = i;
      break;
    }
  }
  if (isVideo) {
    while (first > 0 && !samples[first].sync) first -= 1;
  }
  let last = -1;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (samples[i].dts < end) {
      last = i;
      break;
    }
  }
  return { first, last, samples: samples.slice(first, last + 1) };
}

function assertSegment(fixture, startSec, endSec, options = {}) {
  const inspected = inspectMp4(fixture.bytes);
  assert.equal(inspected.ok, true, `inspect failed: ${inspected.code}`);
  const result = buildSegment(inspected.media, startSec, endSec);
  assert.equal(result.ok, true, `build failed: ${result.code} ${result.detail || ""}`);

  const parsed = parseOutput(result.bytes);
  const videoTrack = parsed.tracks.find((track) => track.handler === "vide");
  const audioTrack = parsed.tracks.find((track) => track.handler === "soun");
  assert.ok(videoTrack, "output lost the video track");
  assert.ok(audioTrack, "output lost the audio track");

  const videoExpected = expectedSelection(
    fixture.video.samples,
    startSec,
    endSec,
    fixture.video.timescale,
    true,
  );
  const audioExpected = expectedSelection(
    fixture.audio.samples,
    startSec,
    endSec,
    fixture.audio.timescale,
    false,
  );

  assert.equal(videoTrack.sampleCount, videoExpected.samples.length, "video sample count");
  assert.equal(audioTrack.sampleCount, audioExpected.samples.length, "audio sample count");

  // Samples and bytes must match the source range exactly.
  const output = inspectMp4(result.bytes);
  assert.equal(output.ok, true);
  const outVideo = output.media.tracks.find((track) => track.handler === "vide");
  const outAudio = output.media.tracks.find((track) => track.handler === "soun");
  for (let i = 0; i < videoExpected.samples.length; i += 1) {
    const expected = fixture.video.samples[videoExpected.first + i];
    const sample = outVideo.samples[i];
    assert.equal(sample.size, expected.size, `video sample ${i} size`);
    assert.deepEqual(
      result.bytes.subarray(sample.offset, sample.offset + sample.size),
      expected.bytes,
      `video sample ${i} payload`,
    );
  }
  for (let i = 0; i < audioExpected.samples.length; i += 1) {
    const expected = fixture.audio.samples[audioExpected.first + i];
    const sample = outAudio.samples[i];
    assert.equal(sample.size, expected.size, `audio sample ${i} size`);
    assert.deepEqual(
      result.bytes.subarray(sample.offset, sample.offset + sample.size),
      expected.bytes,
      `audio sample ${i} payload`,
    );
  }

  // Presentation duration in the movie timescale.
  const expectedDuration = options.expectedMovieDuration ?? Math.round((endSec - startSec) * 1000);
  assert.ok(
    Math.abs(parsed.movieDuration - expectedDuration) <= 1,
    `movie duration ${parsed.movieDuration} != ${expectedDuration}`,
  );
  assert.equal(parsed.movieTimescale, 1000);
  for (const track of parsed.tracks) {
    assert.ok(Math.abs(track.tkhdDuration - parsed.movieDuration) <= 1, "tkhd duration");
  }

  // Media duration equals the kept samples.
  const videoMediaDuration = videoExpected.samples.reduce((total, sample) => total + sample.dur, 0);
  const audioMediaDuration = audioExpected.samples.reduce((total, sample) => total + sample.dur, 0);
  assert.equal(videoTrack.mdhdDuration, videoMediaDuration, "video mdhd duration");
  assert.equal(audioTrack.mdhdDuration, audioMediaDuration, "audio mdhd duration");

  // The start offset is expressed exactly with an edit list.
  const videoStart = Math.round(startSec * fixture.video.timescale);
  const videoElst = Math.max(0, videoStart - videoExpected.samples[0].dts);
  if (videoElst > 0) {
    assert.ok(videoTrack.elstEntries, "missing video edit list");
    assert.equal(videoTrack.elstEntries.length, 1);
    assert.equal(videoTrack.elstEntries[0].mediaTime, videoElst, "video elst media_time");
    assert.ok(Math.abs(videoTrack.elstEntries[0].durationMs - expectedDuration) <= 1, "video elst duration");
  } else {
    assert.equal(videoTrack.elstEntries, null, "unexpected video edit list");
  }

  // All chunk offsets point inside the mdat payload, and the payload is fully used.
  const sizeTotal = parsed.tracks.reduce(
    (total, track) => total + track.sampleSizes.reduce((sum, size) => sum + size, 0),
    0,
  );
  assert.equal(parsed.mdatPayloadLength, sizeTotal, "mdat payload must contain exactly the samples");
  for (const track of parsed.tracks) {
    for (const offset of track.chunkOffsets) {
      assert.ok(
        offset >= parsed.mdatPayloadStart && offset < parsed.mdatPayloadStart + parsed.mdatPayloadLength,
        "chunk offset outside mdat",
      );
    }
  }

  return { result, parsed, videoTrack, audioTrack, outVideo, outAudio };
}

/* ------------------------------------------------------------------ *
 * Tests
 * ------------------------------------------------------------------ */

const fixture = makeFixture();

{
  const inspected = inspectMp4(fixture.bytes);
  assert.equal(inspected.ok, true, `fixture must parse: ${inspected.code} ${inspected.detail || ""}`);
  const info = inspected.info;
  assert.equal(info.trackCount, 2);
  assert.equal(info.hasVideo, true);
  assert.equal(info.hasAudio, true);
  assert.equal(info.width, 640);
  assert.equal(info.height, 360);
  assert.equal(info.codec, "avc1");
  assert.equal(info.audioCodec, "mp4a");
  assert.equal(info.videoSamples, 300);
  assert.ok(Math.abs(info.duration - 10.0047) < 0.001, `duration ${info.duration}`);
  assert.ok(Math.abs(info.fps - 29.986) < 0.01, `fps ${info.fps}`);
  console.log("ok - fixture parses");
}

{
  const { result, parsed } = assertSegment(fixture, 3.1, 7.4);
  assert.ok(result.bytes.length > 4000);
  assert.equal(parsed.tracks.length, 2);
  console.log("ok - trim 3.1s..7.4s keeps exact sample payloads and edit list");
}

{
  assertSegment(fixture, 0, 10);
  console.log("ok - full range copy");
}

{
  const { videoTrack } = assertSegment(fixture, 5, 7);
  assert.equal(videoTrack.elst, null, "start on a keyframe needs no edit list");
  console.log("ok - keyframe aligned start");
}

{
  assertSegment(fixture, 9.9, 10);
  console.log("ok - trim near end of file");
}

{
  assertSegment(fixture, 0.5, 1.5);
  console.log("ok - mid-GOP start uses an edit list");
}

{
  const shifted = makeFixture({ editMediaTime: 1001 });
  const inspected = inspectMp4(shifted.bytes);
  assert.equal(inspected.ok, true);
  const result = buildSegment(inspected.media, 3.1, 3.2);
  assert.equal(result.ok, true, result.code);
  const parsed = parseOutput(result.bytes);
  const videoTrack = parsed.tracks.find((track) => track.handler === "vide");
  // media time = edit offset (1001) + 3.1s * 30000 = 94001 -> keyframe 90000 -> elst 4001
  assert.equal(videoTrack.elstEntries[0].mediaTime, 4001);
  console.log("ok - source edit list offset is honoured");
}

{
  const sizes = [];
  for (let i = 0; i < 40; i += 1) {
    const start = Math.random() * 9;
    const end = start + 0.05 + Math.random() * (10 - start - 0.05);
    sizes.push(assertSegment(fixture, start, end).result.bytes.length);
  }
  console.log(`ok - ${sizes.length} random ranges remux and re-parse`);
}

{
  assert.equal(inspectMp4(new Uint8Array(4)).code, "notMp4");
  const garbage = new Uint8Array(64).fill(7);
  assert.equal(inspectMp4(garbage).code, "notMp4");
  const inspected = inspectMp4(fixture.bytes);
  assert.equal(buildSegment(inspected.media, 5, 5).code, "emptyRange");
  assert.equal(buildSegment(inspected.media, 7, 3).code, "emptyRange");
  const truncated = fixture.bytes.slice(0, 200);
  const truncatedResult = inspectMp4(truncated);
  assert.equal(truncatedResult.ok, false);
  console.log("ok - invalid input is rejected");
}

{
  const inspected = inspectMp4(fixture.bytes);
  const result = buildSegment(inspected.media, 0, 10);
  assert.equal(parseOutput(result.bytes).movieDuration, 10000);
  console.log("ok - output movie duration");
}

{
  const inspected = inspectMp4(fixture.bytes);
  const assertMerged = (ranges) => {
    const result = buildMerged(inspected.media, ranges);
    assert.equal(result.ok, true, `merge failed: ${result.code} ${result.detail || ""}`);
    const parsed = parseOutput(result.bytes);
    const output = inspectMp4(result.bytes);
    assert.equal(output.ok, true);
    const video = parsed.tracks.find((track) => track.handler === "vide");
    const audio = parsed.tracks.find((track) => track.handler === "soun");
    const outVideo = output.media.tracks.find((track) => track.handler === "vide");
    const outAudio = output.media.tracks.find((track) => track.handler === "soun");

    const expectedVideo = [];
    const expectedAudio = [];
    for (const range of ranges) {
      const v = expectedSelection(fixture.video.samples, range.start, range.end, fixture.video.timescale, true);
      expectedVideo.push(...fixture.video.samples.slice(v.first, v.last + 1));
      const a = expectedSelection(fixture.audio.samples, range.start, range.end, fixture.audio.timescale, false);
      expectedAudio.push(...fixture.audio.samples.slice(a.first, a.last + 1));
    }

    assert.equal(video.sampleCount, expectedVideo.length, "merged video sample count");
    assert.equal(audio.sampleCount, expectedAudio.length, "merged audio sample count");
    for (let i = 0; i < expectedVideo.length; i += 1) {
      const expected = expectedVideo[i];
      const sample = outVideo.samples[i];
      assert.equal(sample.size, expected.size);
      assert.deepEqual(
        result.bytes.subarray(sample.offset, sample.offset + sample.size),
        expected.bytes,
        `merged video payload ${i}`,
      );
    }
    for (let i = 0; i < expectedAudio.length; i += 1) {
      const expected = expectedAudio[i];
      const sample = outAudio.samples[i];
      assert.equal(sample.size, expected.size);
      assert.deepEqual(
        result.bytes.subarray(sample.offset, sample.offset + sample.size),
        expected.bytes,
        `merged audio payload ${i}`,
      );
    }

    const expectedDuration = ranges.reduce(
      (total, range) => total + Math.round((range.end - range.start) * 1000),
      0,
    );
    assert.equal(parsed.movieDuration, expectedDuration, "merged movie duration");
    assert.equal(result.durationMs, expectedDuration);
    if (ranges.length > 1) {
      assert.equal(video.elstEntries.length, ranges.length, "one edit per range (video)");
      assert.equal(audio.elstEntries.length, ranges.length, "one edit per range (audio)");
      assert.deepEqual(
        video.elstEntries.map((entry) => entry.durationMs),
        ranges.map((range) => Math.round((range.end - range.start) * 1000)),
      );
    } else {
      // A single range that starts on the first sample needs no edit list.
      assert.ok(video.elstEntries === null || video.elstEntries.length === 1);
    }
    const videoMediaDuration = expectedVideo.reduce((total, sample) => total + sample.dur, 0);
    assert.equal(video.mdhdDuration, videoMediaDuration);
    assert.equal(
      parsed.mdatPayloadLength,
      parsed.tracks.reduce((total, track) => total + track.sampleSizes.reduce((s, v) => s + v, 0), 0),
    );
    return { parsed, output, result };
  };

  assertMerged([
    { start: 3.1, end: 4.2 },
    { start: 6.0, end: 7.0 },
  ]);
  assertMerged([{ start: 0, end: 10 }]);
  // The list order is the merged order.
  const reversed = assertMerged([
    { start: 6.0, end: 7.0 },
    { start: 1.0, end: 2.0 },
  ]);
  assert.ok(reversed.parsed.movieDuration === 2000);
  assert.ok(reversed.parsed.tracks.find((track) => track.handler === "vide").elstEntries[1].mediaTime > 0);
  console.log("ok - merged export keeps exact range order, durations and edit-list entries");
}

{
  assert.equal(formatTimecode(65.5), "01:05.500");
  assert.equal(formatTimecode(3661.25), "01:01:01.250");
  assert.equal(formatTimecode(0), "00:00.000");
  assert.equal(describeCodec("avc1"), "H.264");
  assert.equal(describeCodec("hvc1"), "H.265");
  console.log("ok - display helpers");
}

console.log("all core tests passed");
