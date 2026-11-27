/*!
 * @local/mp4-workbench 1.0.0 - generated file, do not edit.
 * Sources: src/core.js, src/ui.js, src/entry.js (build.mjs).
 */
window.__ModuleLoader__.load({
  id: "@local/mp4-workbench",
  factory(require) {
    "use strict";
    const React = require("react");
    const h = React.createElement;

/*!
 * mp4-workbench core: ISO BMFF (MP4) parsing and lossless segment export.
 *
 * The module is intentionally dependency free and DOM free so it can be tested
 * in Node and bundled into the DSH client plugin unchanged.
 *
 * Strategy: parse the sample tables of every track, then rewrite a clean
 * `ftyp` + `moov` + `mdat` containing only the samples inside the requested
 * range. Cuts start on a sync sample; the exact start is expressed with an
 * edit list (elst) so no frame data has to be re-encoded.
 */

/* ------------------------------------------------------------------ *
 * Byte helpers
 * ------------------------------------------------------------------ */

function readU16(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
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

function readFourcc(bytes, offset) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function writeU32(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function writeU64(bytes, offset, value) {
  writeU32(bytes, offset, Math.floor(value / 4294967296));
  writeU32(bytes, offset + 4, value % 4294967296);
}

function writeFourcc(bytes, offset, type) {
  bytes[offset] = type.charCodeAt(0);
  bytes[offset + 1] = type.charCodeAt(1);
  bytes[offset + 2] = type.charCodeAt(2);
  bytes[offset + 3] = type.charCodeAt(3);
}

function u16(value) {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff]);
}

function u32(value) {
  const out = new Uint8Array(4);
  writeU32(out, 0, value);
  return out;
}

function u64(value) {
  const out = new Uint8Array(8);
  writeU64(out, 0, value);
  return out;
}

function i32(value) {
  return u32(value >>> 0);
}

function fourcc(type) {
  const out = new Uint8Array(4);
  writeFourcc(out, 0, type);
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function makeBox(type, parts) {
  const body = concatBytes(parts);
  const out = new Uint8Array(8 + body.length);
  writeU32(out, 0, out.length);
  writeFourcc(out, 4, type);
  out.set(body, 8);
  return out;
}

function makeFullBox(type, version, flags, parts) {
  const head = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return makeBox(type, [head].concat(parts));
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/* ------------------------------------------------------------------ *
 * Box parsing
 * ------------------------------------------------------------------ */

function parseBoxList(bytes, start, end) {
  const list = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readU32(bytes, offset);
    const type = readFourcc(bytes, offset + 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = readU64(bytes, offset + 8);
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (!Number.isFinite(size) || size < header || offset + size > end) break;
    list.push({
      type,
      start: offset,
      size,
      header,
      body: offset + header,
      end: offset + size,
    });
    offset += size;
  }
  return list;
}

function boxVersion(bytes, box) {
  return bytes[box.body];
}

function findBox(list, type) {
  for (const box of list) {
    if (box.type === type) return box;
  }
  return null;
}

function findBoxes(list, type) {
  return list.filter((box) => box.type === type);
}

/* ------------------------------------------------------------------ *
 * Table readers
 * ------------------------------------------------------------------ */

function parseTimeToSample(bytes, box) {
  const count = readU32(bytes, box.body + 4);
  const entries = [];
  let offset = box.body + 8;
  for (let i = 0; i < count && offset + 8 <= box.end; i += 1) {
    entries.push({ count: readU32(bytes, offset), delta: readU32(bytes, offset + 4) });
    offset += 8;
  }
  return entries;
}

function parseCompositionOffsets(bytes, box) {
  const version = boxVersion(bytes, box);
  const count = readU32(bytes, box.body + 4);
  const entries = [];
  let offset = box.body + 8;
  for (let i = 0; i < count && offset + 8 <= box.end; i += 1) {
    entries.push({
      count: readU32(bytes, offset),
      value: version === 1 ? readI32(bytes, offset + 4) : readU32(bytes, offset + 4),
    });
    offset += 8;
  }
  return { version, entries };
}

function parseSampleToChunk(bytes, box) {
  const count = readU32(bytes, box.body + 4);
  const entries = [];
  let offset = box.body + 8;
  for (let i = 0; i < count && offset + 12 <= box.end; i += 1) {
    entries.push({
      firstChunk: readU32(bytes, offset),
      samplesPerChunk: readU32(bytes, offset + 4),
      sampleDescriptionIndex: readU32(bytes, offset + 8),
    });
    offset += 12;
  }
  return entries;
}

function parseSampleSizes(bytes, box) {
  if (box.type === "stsz") {
    const uniform = readU32(bytes, box.body + 4);
    const count = readU32(bytes, box.body + 8);
    if (uniform !== 0) {
      return { uniform, sizes: null, count };
    }
    const sizes = new Uint32Array(count);
    let offset = box.body + 12;
    for (let i = 0; i < count && offset + 4 <= box.end; i += 1) {
      sizes[i] = readU32(bytes, offset);
      offset += 4;
    }
    return { uniform: 0, sizes, count };
  }
  // stz2: compact sample size
  const fieldSize = bytes[box.body + 7];
  const count = readU32(bytes, box.body + 8);
  const sizes = new Uint32Array(count);
  let offset = box.body + 12;
  if (fieldSize === 4) {
    for (let i = 0; i < count; i += 1) {
      if (offset + 1 > box.end) break;
      const byte = bytes[offset];
      sizes[i] = i % 2 === 0 ? byte >> 4 : byte & 0x0f;
      if (i % 2 === 1) offset += 1;
    }
  } else if (fieldSize === 8) {
    for (let i = 0; i < count && offset + 1 <= box.end; i += 1) {
      sizes[i] = bytes[offset];
      offset += 1;
    }
  } else {
    for (let i = 0; i < count && offset + 2 <= box.end; i += 1) {
      sizes[i] = readU16(bytes, offset);
      offset += 2;
    }
  }
  return { uniform: 0, sizes, count };
}

function parseChunkOffsets(bytes, box) {
  const count = readU32(bytes, box.body + 4);
  const offsets = new Array(count);
  let offset = box.body + 8;
  for (let i = 0; i < count; i += 1) {
    if (box.type === "co64") {
      if (offset + 8 > box.end) break;
      offsets[i] = readU64(bytes, offset);
      offset += 8;
    } else {
      if (offset + 4 > box.end) break;
      offsets[i] = readU32(bytes, offset);
      offset += 4;
    }
  }
  return offsets;
}

function parseSyncSamples(bytes, box) {
  const count = readU32(bytes, box.body + 4);
  const set = new Set();
  let offset = box.body + 8;
  for (let i = 0; i < count && offset + 4 <= box.end; i += 1) {
    set.add(readU32(bytes, offset));
    offset += 4;
  }
  return set;
}

function parseEditList(bytes, box) {
  const version = boxVersion(bytes, box);
  const count = readU32(bytes, box.body + 4);
  const entries = [];
  let offset = box.body + 8;
  for (let i = 0; i < count; i += 1) {
    if (version === 1) {
      if (offset + 20 > box.end) break;
      entries.push({
        segmentDuration: readU64(bytes, offset),
        mediaTime: readI64(bytes, offset + 8),
      });
      offset += 20;
    } else {
      if (offset + 12 > box.end) break;
      entries.push({
        segmentDuration: readU32(bytes, offset),
        mediaTime: readI32(bytes, offset + 4),
      });
      offset += 12;
    }
  }
  return entries;
}

/* ------------------------------------------------------------------ *
 * Track parsing
 * ------------------------------------------------------------------ */

function parseTrak(bytes, trakBox, movieTimescale) {
  const trakChildren = parseBoxList(bytes, trakBox.body, trakBox.end);
  const tkhd = findBox(trakChildren, "tkhd");
  const mdia = findBox(trakChildren, "mdia");
  if (!tkhd || !mdia) return null;

  const mdiaChildren = parseBoxList(bytes, mdia.body, mdia.end);
  const mdhd = findBox(mdiaChildren, "mdhd");
  const hdlr = findBox(mdiaChildren, "hdlr");
  const minf = findBox(mdiaChildren, "minf");
  if (!mdhd || !minf) return null;

  const version = boxVersion(bytes, mdhd);
  const timescale = version === 1 ? readU32(bytes, mdhd.body + 20) : readU32(bytes, mdhd.body + 12);
  if (!timescale) return null;

  const minfChildren = parseBoxList(bytes, minf.body, minf.end);
  const stbl = findBox(minfChildren, "stbl");
  if (!stbl) return null;
  const stblChildren = parseBoxList(bytes, stbl.body, stbl.end);

  const stsd = findBox(stblChildren, "stsd");
  const stts = findBox(stblChildren, "stts");
  const stsz = findBox(stblChildren, "stsz") || findBox(stblChildren, "stz2");
  const stsc = findBox(stblChildren, "stsc");
  const stco = findBox(stblChildren, "stco") || findBox(stblChildren, "co64");
  if (!stsd || !stts || !stsz || !stsc || !stco) return null;

  const timeToSample = parseTimeToSample(bytes, stts);
  const sampleSizes = parseSampleSizes(bytes, stsz);
  const sampleToChunk = parseSampleToChunk(bytes, stsc);
  const chunkOffsets = parseChunkOffsets(bytes, stco);
  const ctts = findBox(stblChildren, "ctts");
  const composition = ctts ? parseCompositionOffsets(bytes, ctts) : null;
  const stss = findBox(stblChildren, "stss");
  const syncSet = stss ? parseSyncSamples(bytes, stss) : null;

  // Expand chunk mapping into one entry per chunk.
  const chunkCount = chunkOffsets.length;
  const chunkSamples = new Array(chunkCount);
  const chunkDescriptions = new Array(chunkCount);
  for (let i = 0; i < sampleToChunk.length; i += 1) {
    const entry = sampleToChunk[i];
    const next = i + 1 < sampleToChunk.length ? sampleToChunk[i + 1].firstChunk : chunkCount + 1;
    const lastChunk = Math.min(next, chunkCount + 1);
    for (let chunk = entry.firstChunk; chunk < lastChunk; chunk += 1) {
      const index = chunk - 1;
      if (index < 0 || index >= chunkCount) continue;
      chunkSamples[index] = entry.samplesPerChunk;
      chunkDescriptions[index] = entry.sampleDescriptionIndex || 1;
    }
  }

  const samples = [];
  let sampleIndex = 0;
  for (let chunk = 0; chunk < chunkCount; chunk += 1) {
    const perChunk = chunkSamples[chunk] || 0;
    const description = chunkDescriptions[chunk] || 1;
    let offset = chunkOffsets[chunk];
    for (let i = 0; i < perChunk; i += 1) {
      if (sampleIndex >= sampleSizes.count) break;
      const size = sampleSizes.uniform !== 0 ? sampleSizes.uniform : sampleSizes.sizes[sampleIndex];
      samples.push({
        offset,
        size,
        description,
        dts: 0,
        dur: 0,
        cts: 0,
        sync: true,
      });
      offset += size;
      sampleIndex += 1;
    }
  }
  if (!samples.length) return null;

  // Decode timestamps.
  let cursor = 0;
  for (const entry of timeToSample) {
    for (let i = 0; i < entry.count && cursor < samples.length; i += 1) {
      samples[cursor].dur = entry.delta;
      cursor += 1;
    }
  }
  if (cursor < samples.length) {
    const fill = samples[Math.max(0, cursor - 1)].dur || 0;
    for (let i = cursor; i < samples.length; i += 1) samples[i].dur = fill;
  }
  let dts = 0;
  for (const sample of samples) {
    sample.dts = dts;
    dts += sample.dur;
  }
  const mediaDuration = dts;

  // Composition offsets (B-frames).
  if (composition && composition.entries && composition.entries.length) {
    let index = 0;
    for (const entry of composition.entries) {
      for (let i = 0; i < entry.count && index < samples.length; i += 1) {
        samples[index].cts = entry.value;
        index += 1;
      }
    }
  }

  // Sync samples.
  if (syncSet && syncSet.size > 0) {
    for (let i = 0; i < samples.length; i += 1) samples[i].sync = syncSet.has(i + 1);
    if (!samples.some((sample) => sample.sync)) {
      for (const sample of samples) sample.sync = true;
    }
  }

  // Presentation mapping from the source edit list.
  const edit = { mediaTime: 0, emptySeconds: 0 };
  const edts = findBox(trakChildren, "edts");
  if (edts) {
    const elst = findBox(parseBoxList(bytes, edts.body, edts.end), "elst");
    if (elst) {
      const entries = parseEditList(bytes, elst);
      let empty = 0;
      for (const entry of entries) {
        if (entry.mediaTime < 0) {
          empty += entry.segmentDuration;
        } else {
          edit.mediaTime = entry.mediaTime;
          break;
        }
      }
      if (movieTimescale) edit.emptySeconds = empty / movieTimescale;
    }
  }

  // Track geometry and codec.
  const tkhdVersion = boxVersion(bytes, tkhd);
  const trackId = readU32(bytes, tkhd.body + (tkhdVersion === 1 ? 20 : 12));
  const width = readU32(bytes, tkhd.end - 8) / 65536;
  const height = readU32(bytes, tkhd.end - 4) / 65536;
  const handler = hdlr ? readFourcc(bytes, hdlr.body + 8) : "";
  const entryCount = readU32(bytes, stsd.body + 4);
  const codec = entryCount > 0 ? readFourcc(bytes, stsd.body + 12) : "";

  const prefixBoxes = [];
  for (const box of minfChildren) {
    if (box.type === "vmhd" || box.type === "smhd" || box.type === "dinf" || box.type === "nmhd") {
      prefixBoxes.push(box);
    }
  }

  return {
    handler,
    codec,
    trackId,
    width: Math.round(width),
    height: Math.round(height),
    timescale,
    mediaDuration,
    samples,
    edit,
    boxes: {
      tkhd,
      mdhd,
      hdlr,
      stsd,
      prefixBoxes,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Public: inspect an MP4 file
 * ------------------------------------------------------------------ */

function fail(code, detail) {
  return { ok: false, code, detail: detail || null };
}

function inspectMp4(buffer) {
  try {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length < 16) return fail("notMp4");
    const topLevel = parseBoxList(bytes, 0, bytes.length);
    if (!topLevel.length) return fail("notMp4");
    const ftyp = findBox(topLevel, "ftyp");
    const moov = findBox(topLevel, "moov");
    if (!ftyp && !moov) return fail("notMp4");
    if (findBox(topLevel, "moof")) return fail("fragmented");
    if (!moov) return fail("noMoov");

    const moovChildren = parseBoxList(bytes, moov.body, moov.end);
    if (findBox(moovChildren, "mvex")) return fail("fragmented");
    const mvhd = findBox(moovChildren, "mvhd");
    if (!mvhd) return fail("noMoov");
    const mvhdVersion = boxVersion(bytes, mvhd);
    const movieTimescale =
      mvhdVersion === 1 ? readU32(bytes, mvhd.body + 20) : readU32(bytes, mvhd.body + 12);

    const tracks = [];
    for (const trakBox of findBoxes(moovChildren, "trak")) {
      const track = parseTrak(bytes, trakBox, movieTimescale || 1000);
      if (track) tracks.push(track);
    }
    if (!tracks.length) return fail("noTrack");

    // Reject sample offsets outside the file early instead of emitting broken data.
    for (const track of tracks) {
      for (const sample of track.samples) {
        if (
          !Number.isFinite(sample.offset) ||
          !Number.isFinite(sample.size) ||
          sample.offset < 0 ||
          sample.offset + sample.size > bytes.length
        ) {
          return fail("corrupt");
        }
      }
    }

    const duration = tracks.reduce(
      (max, track) => Math.max(max, track.mediaDuration / track.timescale),
      0,
    );
    if (!(duration > 0)) return fail("emptyDuration");

    const videoTrack = tracks.find((track) => track.handler === "vide") || null;
    const audioTrack = tracks.find((track) => track.handler === "soun") || null;
    const videoSamples = videoTrack ? videoTrack.samples.length : 0;

    const media = {
      bytes,
      movieTimescale: movieTimescale || 1000,
      tracks,
      info: {
        duration,
        width: videoTrack ? videoTrack.width : 0,
        height: videoTrack ? videoTrack.height : 0,
        codec: videoTrack ? videoTrack.codec : tracks[0].codec,
        audioCodec: audioTrack ? audioTrack.codec : "",
        hasVideo: Boolean(videoTrack),
        hasAudio: Boolean(audioTrack),
        trackCount: tracks.length,
        videoTrackCount: tracks.filter((track) => track.handler === "vide").length,
        audioTrackCount: tracks.filter((track) => track.handler === "soun").length,
        otherTrackCount: tracks.filter(
          (track) => track.handler !== "vide" && track.handler !== "soun",
        ).length,
        videoSamples,
        fps: videoTrack && duration > 0 ? videoSamples / duration : 0,
      },
    };
    return { ok: true, media, info: media.info };
  } catch (error) {
    return fail("corrupt", error && error.message ? String(error.message) : String(error));
  }
}

/* ------------------------------------------------------------------ *
 * Public: export one segment
 * ------------------------------------------------------------------ */

function selectSamples(track, startSeconds, endSeconds) {
  const { timescale, samples } = track;
  if (!samples.length) return null;
  const base = track.edit.mediaTime;
  const empty = track.edit.emptySeconds;
  const mediaStartRaw = base + (startSeconds - empty) * timescale;
  const mediaEndRaw = base + (endSeconds - empty) * timescale;
  let mediaStart = clamp(mediaStartRaw, 0, track.mediaDuration);
  let mediaEnd = clamp(mediaEndRaw, 0, track.mediaDuration);
  if (!(mediaEnd > mediaStart)) return null;

  let first = 0;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (samples[i].dts <= mediaStart) {
      first = i;
      break;
    }
  }
  if (track.handler === "vide") {
    while (first > 0 && !samples[first].sync) first -= 1;
    if (!samples[first].sync) {
      // The file does not start on a keyframe: start at the next sync sample so
      // the segment is still decodable on its own.
      let next = first + 1;
      while (next < samples.length && !samples[next].sync) next += 1;
      if (next < samples.length) first = next;
    }
  }

  let last = -1;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (samples[i].dts < mediaEnd) {
      last = i;
      break;
    }
  }
  if (last < first) return null;

  const selected = samples.slice(first, last + 1);
  let mediaDuration = 0;
  for (const sample of selected) mediaDuration += sample.dur;

  // Chunk the selected samples (32 per chunk is a good size/latency tradeoff).
  const chunks = [];
  let relativeOffset = 0;
  for (let i = 0; i < selected.length; i += 1) {
    const sample = selected[i];
    const current = chunks.length ? chunks[chunks.length - 1] : null;
    if (
      !current ||
      current.count >= 32 ||
      current.sampleDescriptionIndex !== sample.description ||
      current.offset + current.byteLength !== relativeOffset
    ) {
      chunks.push({
        offset: relativeOffset,
        count: 0,
        byteLength: 0,
        sampleDescriptionIndex: sample.description,
      });
    }
    const chunk = chunks[chunks.length - 1];
    chunk.count += 1;
    chunk.byteLength += sample.size;
    relativeOffset += sample.size;
  }

  const elstMediaTime = Math.max(0, Math.round(mediaStart - selected[0].dts));

  return {
    track,
    samples: selected,
    chunks,
    dataSize: relativeOffset,
    mediaDuration,
    elstMediaTime,
  };
}

/** Groups samples into chunks the same way single-range selection does. */
function buildChunks(samples) {
  const chunks = [];
  let offset = 0;
  for (const sample of samples) {
    const current = chunks.length ? chunks[chunks.length - 1] : null;
    if (
      !current ||
      current.count >= 32 ||
      current.sampleDescriptionIndex !== sample.description
    ) {
      chunks.push({
        offset,
        count: 0,
        byteLength: 0,
        sampleDescriptionIndex: sample.description,
      });
    }
    const chunk = chunks[chunks.length - 1];
    chunk.count += 1;
    chunk.byteLength += sample.size;
    offset += sample.size;
  }
  return chunks;
}

/**
 * Joins several source ranges of one track into a single continuous media
 * timeline. Each range keeps its own edit-list entry, so the exact in point of
 * every range survives the merge without re-encoding.
 */
function prepareMergedTrack(track, ranges) {
  const samples = [];
  const elst = [];
  let cursor = 0;
  for (const range of ranges) {
    const selected = selectSamples(track, range.start, range.end);
    const durationMs = Math.max(1, Math.round((range.end - range.start) * 1000));
    if (!selected) {
      elst.push({ durationMs, mediaTime: -1 });
      continue;
    }
    const firstDts = selected.samples[0].dts;
    for (const sample of selected.samples) {
      samples.push({
        offset: sample.offset,
        size: sample.size,
        description: sample.description,
        dts: cursor + (sample.dts - firstDts),
        dur: sample.dur,
        cts: sample.cts,
        sync: sample.sync,
      });
    }
    elst.push({ durationMs, mediaTime: cursor + selected.elstMediaTime });
    cursor += selected.mediaDuration;
  }
  if (!samples.length) return null;
  return {
    track,
    samples,
    chunks: buildChunks(samples),
    dataSize: samples.reduce((total, sample) => total + sample.size, 0),
    mediaDuration: cursor,
    elst,
  };
}

function buildStts(samples) {
  const runs = [];
  for (const sample of samples) {
    const last = runs[runs.length - 1];
    if (last && last.delta === sample.dur) last.count += 1;
    else runs.push({ count: 1, delta: sample.dur });
  }
  const parts = [u32(runs.length)];
  for (const run of runs) parts.push(u32(run.count), u32(run.delta));
  return makeFullBox("stts", 0, 0, parts);
}

function buildCtts(samples) {
  if (!samples.some((sample) => sample.cts !== 0)) return null;
  const negative = samples.some((sample) => sample.cts < 0);
  const runs = [];
  for (const sample of samples) {
    const last = runs[runs.length - 1];
    if (last && last.value === sample.cts) last.count += 1;
    else runs.push({ count: 1, value: sample.cts });
  }
  const parts = [u32(runs.length)];
  for (const run of runs) parts.push(u32(run.count), negative ? i32(run.value) : u32(run.value));
  return makeFullBox("ctts", negative ? 1 : 0, 0, parts);
}

function buildStss(samples) {
  const syncIndices = [];
  samples.forEach((sample, index) => {
    if (sample.sync) syncIndices.push(index + 1);
  });
  if (syncIndices.length === samples.length) return null;
  const parts = [u32(syncIndices.length)];
  for (const index of syncIndices) parts.push(u32(index));
  return makeFullBox("stss", 0, 0, parts);
}

function buildStsc(chunks) {
  const runs = [];
  chunks.forEach((chunk, index) => {
    const firstChunk = index + 1;
    const last = runs[runs.length - 1];
    if (
      last &&
      last.samplesPerChunk === chunk.count &&
      last.sampleDescriptionIndex === chunk.sampleDescriptionIndex
    ) {
      return;
    }
    runs.push({
      firstChunk,
      samplesPerChunk: chunk.count,
      sampleDescriptionIndex: chunk.sampleDescriptionIndex,
    });
  });
  const parts = [u32(runs.length)];
  for (const run of runs) {
    parts.push(u32(run.firstChunk), u32(run.samplesPerChunk), u32(run.sampleDescriptionIndex));
  }
  return makeFullBox("stsc", 0, 0, parts);
}

function buildStsz(samples) {
  const parts = [u32(0), u32(samples.length)];
  for (const sample of samples) parts.push(u32(sample.size));
  return makeFullBox("stsz", 0, 0, parts);
}

function buildChunkOffsetBox(prepared, dataStart, useCo64) {
  const parts = [u32(prepared.chunks.length)];
  for (const chunk of prepared.chunks) {
    const offset = dataStart + prepared.dataOffset + chunk.offset;
    parts.push(useCo64 ? u64(offset) : u32(offset));
  }
  return makeFullBox(useCo64 ? "co64" : "stco", 0, 0, parts);
}

function buildElst(entries) {
  const need64 = entries.some(
    (entry) => entry.mediaTime > 0x7fffffff || entry.durationMs > 0xffffffff,
  );
  const version = need64 ? 1 : 0;
  const parts = [u32(entries.length)];
  for (const entry of entries) {
    parts.push(need64 ? u64(entry.durationMs) : u32(entry.durationMs));
    if (entry.mediaTime < 0) {
      const allOnes = new Uint8Array(8);
      allOnes.fill(0xff);
      parts.push(need64 ? allOnes : i32(-1));
    } else {
      parts.push(need64 ? u64(entry.mediaTime) : i32(entry.mediaTime));
    }
    parts.push(u16(1), u16(0)); // media_rate = 1.0
  }
  return makeFullBox("elst", version, 0, parts);
}

function copyBoxWithDuration(bytes, box, duration, durationOffsetBody, durationSize) {
  const raw = bytes.slice(box.start, box.end);
  const offset = box.header + durationOffsetBody;
  if (durationSize === 8) writeU64(raw, offset, duration);
  else writeU32(raw, offset, duration);
  return raw;
}

function buildMoov(media, prepared, segmentDurationMs, dataStart, useCo64) {
  const bytes = media.bytes;
  const nextTrackId =
    prepared.reduce((max, entry) => Math.max(max, entry.track.trackId || 0), 0) + 1;
  const mvhd = makeFullBox("mvhd", 0, 0, [
    u32(0), // creation
    u32(0), // modification
    u32(1000), // timescale
    u32(segmentDurationMs),
    u32(0x00010000), // rate 1.0
    u16(0x0100), // volume 1.0
    u16(0), // reserved
    u32(0),
    u32(0),
    // unity matrix
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
    // pre_defined[6]
    u32(0), u32(0), u32(0), u32(0), u32(0), u32(0),
    u32(nextTrackId),
  ]);

  const traks = [];
  for (const entry of prepared) {
    const track = entry.track;
    const tkhdVersion = boxVersion(bytes, track.boxes.tkhd);
    const tkhd = copyBoxWithDuration(
      bytes,
      track.boxes.tkhd,
      segmentDurationMs,
      tkhdVersion === 1 ? 28 : 20,
      tkhdVersion === 1 ? 8 : 4,
    );
    const mdhdVersion = boxVersion(bytes, track.boxes.mdhd);
    const mdhd = copyBoxWithDuration(
      bytes,
      track.boxes.mdhd,
      entry.mediaDuration,
      mdhdVersion === 1 ? 24 : 16,
      mdhdVersion === 1 ? 8 : 4,
    );

    const stblParts = [
      bytes.slice(track.boxes.stsd.start, track.boxes.stsd.end),
      buildStts(entry.samples),
    ];
    const ctts = buildCtts(entry.samples);
    if (ctts) stblParts.push(ctts);
    const stss = buildStss(entry.samples);
    if (stss) stblParts.push(stss);
    stblParts.push(buildStsc(entry.chunks));
    stblParts.push(buildStsz(entry.samples));
    stblParts.push(buildChunkOffsetBox(entry, dataStart, useCo64));

    const minfParts = [];
    for (const box of track.boxes.prefixBoxes) minfParts.push(bytes.slice(box.start, box.end));
    minfParts.push(makeBox("stbl", stblParts));

    const mdiaParts = [
      mdhd,
      bytes.slice(track.boxes.hdlr.start, track.boxes.hdlr.end),
      makeBox("minf", minfParts),
    ];

    const trakParts = [tkhd];
    const elstEntries = entry.elst || [];
    if (elstEntries.length && (elstEntries.length > 1 || elstEntries[0].mediaTime > 0)) {
      trakParts.push(makeBox("edts", [buildElst(elstEntries)]));
    }
    trakParts.push(makeBox("mdia", mdiaParts));
    traks.push(makeBox("trak", trakParts));
  }

  return makeBox("moov", [mvhd].concat(traks));
}

function buildFtyp(codec) {
  const compatible = ["isom", "iso2", "mp41"];
  if (codec === "avc1" || codec === "avc3") compatible.unshift("avc1");
  else if (codec === "hvc1" || codec === "hev1") compatible.unshift("hvc1");
  else if (codec === "vp09") compatible.unshift("vp09");
  else if (codec === "av01") compatible.unshift("av01");
  compatible.unshift("mp42");
  const parts = [fourcc("mp42"), u32(0)];
  for (const brand of compatible) parts.push(fourcc(brand));
  return makeBox("ftyp", parts);
}

function writeMovie(media, prepared, movieDurationMs) {
  const totalData = prepared.reduce((total, entry) => total + entry.dataSize, 0);
  const largeMdat = totalData + 8 > 0xffffffff;
  const mdatHeaderLength = largeMdat ? 16 : 8;
  const ftyp = buildFtyp(media.info.codec);

  let moov = null;
  let dataStart = 0;
  let useCo64 = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    useCo64 = dataStart + totalData > 0xffffffff;
    moov = buildMoov(media, prepared, movieDurationMs, dataStart, useCo64);
    const nextStart = ftyp.length + moov.length + mdatHeaderLength;
    if (nextStart === dataStart) break;
    dataStart = nextStart;
  }
  if (dataStart + totalData > 0xffffffff && !useCo64) {
    useCo64 = true;
    moov = buildMoov(media, prepared, movieDurationMs, dataStart, useCo64);
    dataStart = ftyp.length + moov.length + mdatHeaderLength;
  }

  const totalLength = dataStart + totalData;
  const out = new Uint8Array(totalLength);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  const mdatStart = ftyp.length + moov.length;
  if (largeMdat) {
    writeU32(out, mdatStart, 1);
    writeFourcc(out, mdatStart + 4, "mdat");
    writeU64(out, mdatStart + 8, totalData + 16);
  } else {
    writeU32(out, mdatStart, totalData + 8);
    writeFourcc(out, mdatStart + 4, "mdat");
  }

  let cursor = mdatStart + mdatHeaderLength;
  for (const entry of prepared) {
    for (const sample of entry.samples) {
      out.set(media.bytes.subarray(sample.offset, sample.offset + sample.size), cursor);
      cursor += sample.size;
    }
  }

  return {
    bytes: out,
    byteLength: totalLength,
    sampleCount: prepared.reduce((total, entry) => total + entry.samples.length, 0),
  };
}

function buildSegment(media, startSeconds, endSeconds) {
  try {
    if (!media || !media.tracks || !media.tracks.length) return fail("noMedia");
    const duration = media.info.duration;
    const start = clamp(Number(startSeconds), 0, duration);
    const end = clamp(Number(endSeconds), 0, duration);
    if (!(end > start)) return fail("emptyRange");

    const segmentDurationMs = Math.max(1, Math.round((end - start) * 1000));
    const prepared = [];
    let trackDataOffset = 0;
    for (const track of media.tracks) {
      const selected = selectSamples(track, start, end);
      if (!selected) continue;
      selected.dataOffset = trackDataOffset;
      trackDataOffset += selected.dataSize;
      selected.elst =
        selected.elstMediaTime > 0
          ? [{ durationMs: segmentDurationMs, mediaTime: selected.elstMediaTime }]
          : [];
      prepared.push(selected);
    }
    if (!prepared.length) return fail("emptyRange");

    const output = writeMovie(media, prepared, segmentDurationMs);
    return {
      ok: true,
      bytes: output.bytes,
      byteLength: output.byteLength,
      sampleCount: output.sampleCount,
      start,
      end,
      durationMs: segmentDurationMs,
    };
  } catch (error) {
    return fail("buildFailed", error && error.message ? String(error.message) : String(error));
  }
}

/**
 * Merges several ranges of the same file into one MP4, in the given order.
 * Every range keeps an edit-list entry, so cuts stay sample-exact and no frame
 * data is re-encoded.
 */
function buildMerged(media, ranges) {
  try {
    if (!media || !media.tracks || !media.tracks.length) return fail("noMedia");
    const duration = media.info.duration;
    const list = (Array.isArray(ranges) ? ranges : [])
      .map((range) => ({
        start: clamp(Number(range && range.start), 0, duration),
        end: clamp(Number(range && range.end), 0, duration),
      }))
      .filter((range) => range.end - range.start >= 0.02);
    if (!list.length) return fail("emptyRange");

    const movieDurationMs = list.reduce(
      (total, range) => total + Math.max(1, Math.round((range.end - range.start) * 1000)),
      0,
    );

    const prepared = [];
    let trackDataOffset = 0;
    for (const track of media.tracks) {
      const entry = prepareMergedTrack(track, list);
      if (!entry) continue;
      entry.dataOffset = trackDataOffset;
      trackDataOffset += entry.dataSize;
      prepared.push(entry);
    }
    if (!prepared.length) return fail("emptyRange");

    const output = writeMovie(media, prepared, movieDurationMs);
    return {
      ok: true,
      bytes: output.bytes,
      byteLength: output.byteLength,
      sampleCount: output.sampleCount,
      durationMs: movieDurationMs,
      rangeCount: list.length,
    };
  } catch (error) {
    return fail("buildFailed", error && error.message ? String(error.message) : String(error));
  }
}

/* ------------------------------------------------------------------ *
 * Display helpers
 * ------------------------------------------------------------------ */

function formatTimecode(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const milliseconds = Math.floor((total % 1) * 1000);
  const whole = Math.floor(total);
  const s = whole % 60;
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  const pad = (value, size) => String(value).padStart(size, "0");
  if (h > 0) return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(milliseconds, 3)}`;
  return `${pad(m, 2)}:${pad(s, 2)}.${pad(milliseconds, 3)}`;
}

function describeCodec(codec) {
  const table = {
    avc1: "H.264",
    avc3: "H.264",
    hvc1: "H.265",
    hev1: "H.265",
    vp09: "VP9",
    av01: "AV1",
    mp4v: "MPEG-4",
    mp4a: "AAC",
    "ac-3": "AC-3",
    "ec-3": "E-AC-3",
    Opus: "Opus",
    fLaC: "FLAC",
    alac: "ALAC",
  };
  return table[codec] || (codec ? codec.toUpperCase() : "MP4");
}


/*!
 * mp4-workbench client UI: a composer-toolbar button that opens a frame-wide
 * editing workbench (import one MP4, mark a range, keep a segment list, export).
 *
 * Rendered with the bundled React runtime; no Harness client package imports.
 */

function createWorkbenchUI(rt) {
  const { React, h, t, locale } = rt;
  const { useState, useEffect, useRef, useMemo, useCallback } = React;

  /* ---------------------------------------------------------------- *
   * Panel state cache
   *
   * The main panel unmounts when the user switches to another sidebar
   * panel, so the imported file and the segment list live in this cache.
   * ---------------------------------------------------------------- */

  const cache = {
    file: null,
    media: null,
    info: null,
    videoUrl: null,
    segments: [],
    inSec: 0,
    outSec: 0,
    segmentSeq: 0,
  };

  function useCachedState(key, initial) {
    const [value, setValue] = useState(() => (key in cache ? cache[key] : initial));
    const set = useCallback(
      (next) => {
        setValue((previous) => {
          const resolved = typeof next === "function" ? next(previous) : next;
          cache[key] = resolved;
          return resolved;
        });
      },
      [key],
    );
    return [value, set];
  }

  function useLocaleRevision() {
    const [, force] = useState(0);
    useEffect(() => locale.subscribe(() => force((value) => value + 1)), [locale]);
  }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function fileNameBase(file) {
    return file && file.name ? file.name.replace(/\.mp4$/i, "") : "clip";
  }

  /* ---------------------------------------------------------------- *
   * Icons (inline, stroke = currentColor)
   * ---------------------------------------------------------------- */

  function icon(name, size) {
    const common = {
      viewBox: "0 0 24 24",
      width: size || 16,
      height: size || 16,
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.7,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": true,
      focusable: false,
    };
    const paths = {
      scissors: [
        h("circle", { key: "a", cx: 6, cy: 7, r: 2.4 }),
        h("circle", { key: "b", cx: 6, cy: 17, r: 2.4 }),
        h("path", { key: "c", d: "M8.1 8.4 20 17" }),
        h("path", { key: "d", d: "M8.1 15.6 20 7" }),
      ],
      play: [h("path", { key: "a", d: "M8 5.5v13l11-6.5z", fill: "currentColor", stroke: "none" })],
      pause: [
        h("rect", { key: "a", x: 7, y: 5.5, width: 3.5, height: 13, rx: 1, fill: "currentColor", stroke: "none" }),
        h("rect", { key: "b", x: 13.5, y: 5.5, width: 3.5, height: 13, rx: 1, fill: "currentColor", stroke: "none" }),
      ],
      close: [
        h("path", { key: "a", d: "M6.5 6.5 17.5 17.5" }),
        h("path", { key: "b", d: "M17.5 6.5 6.5 17.5" }),
      ],
      download: [
        h("path", { key: "a", d: "M12 4v10" }),
        h("path", { key: "b", d: "M7.5 10.5 12 15l4.5-4.5" }),
        h("path", { key: "c", d: "M5 19h14" }),
      ],
      trash: [
        h("path", { key: "a", d: "M5 7h14" }),
        h("path", { key: "b", d: "M9.5 7V5h5v2" }),
        h("path", { key: "c", d: "M7.5 7l.8 12h7.4l.8-12" }),
      ],
      plus: [
        h("path", { key: "a", d: "M12 5v14" }),
        h("path", { key: "b", d: "M5 12h14" }),
      ],
      film: [
        h("rect", { key: "a", x: 3, y: 4.5, width: 18, height: 15, rx: 2 }),
        h("path", { key: "b", d: "M7.5 4.5v15" }),
        h("path", { key: "c", d: "M16.5 4.5v15" }),
        h("path", { key: "d", d: "M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21" }),
      ],
      in: [
        h("path", { key: "a", d: "M9 5v14" }),
        h("path", { key: "b", d: "M20 12H13" }),
        h("path", { key: "c", d: "M16 8.5 12.5 12l3.5 3.5" }),
      ],
      out: [
        h("path", { key: "a", d: "M15 5v14" }),
        h("path", { key: "b", d: "M4 12h7" }),
        h("path", { key: "c", d: "M8 8.5 11.5 12 8 15.5" }),
      ],
    };
    return h("svg", common, paths[name] || []);
  }

  /* ---------------------------------------------------------------- *
   * Sidebar panel icon
   *
   * The host renders this inside its own global panel row and supplies the
   * square edge and selected state; the row owns the click and label.
   * ---------------------------------------------------------------- */

  function PanelIcon(props) {
    const edge = props && Number.isFinite(props.size) && props.size > 0 ? props.size : 18;
    return h(
      "svg",
      {
        className: "mp4w-panel-icon",
        viewBox: "0 0 24 24",
        width: edge,
        height: edge,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.4,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
        focusable: false,
      },
      h("circle", { key: "a", cx: 6, cy: 7, r: 2.4 }),
      h("circle", { key: "b", cx: 6, cy: 17, r: 2.4 }),
      h("path", { key: "c", d: "M8.1 8.4 20 17" }),
      h("path", { key: "d", d: "M8.1 15.6 20 7" }),
    );
  }

  /* ---------------------------------------------------------------- *
   * Timeline
   * ---------------------------------------------------------------- */

  function Timeline(props) {
    const { duration, inSec, outSec, playhead, ticks, onDragStart, onNudge } = props;
    const barRef = props.barRef;
    const percent = (seconds) => (duration > 0 ? clamp((seconds / duration) * 100, 0, 100) : 0);

    const handleDown = (kind) => (event) => {
      event.preventDefault();
      event.stopPropagation();
      onDragStart(kind);
    };

    const keyStep = (kind, delta) => {
      const target = kind === "in" ? inSec + delta : outSec + delta;
      onNudge(kind, target);
    };

    return h(
      "div",
      {
        className: "mp4w-timeline",
        ref: barRef,
        title: t("timeline.ticks"),
        onPointerDown: (event) => {
          const rect = barRef.current && barRef.current.getBoundingClientRect();
          if (!rect || !rect.width) return;
          const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
          onDragStart("seek", ratio * duration);
        },
      },
      h(
        "svg",
        { className: "mp4w-ticks", viewBox: "0 0 1000 40", preserveAspectRatio: "none", "aria-hidden": true },
        h("path", { d: ticks, vectorEffect: "non-scaling-stroke" }),
      ),
      h("div", {
        className: "mp4w-timeline__selection",
        style: { left: `${percent(inSec)}%`, width: `${Math.max(0, percent(outSec) - percent(inSec))}%` },
      }),
      h("div", { className: "mp4w-timeline__playhead", style: { left: `${percent(playhead)}%` } }),
      h("div", {
        className: "mp4w-handle mp4w-handle--in",
        style: { left: `${percent(inSec)}%` },
        role: "slider",
        tabIndex: 0,
        "aria-label": t("timeline.in"),
        "aria-valuemin": 0,
        "aria-valuemax": Math.round(duration * 1000),
        "aria-valuenow": Math.round(inSec * 1000),
        onPointerDown: handleDown("in"),
        onKeyDown: (event) => {
          if (event.key === "ArrowLeft") keyStep("in", -0.1);
          else if (event.key === "ArrowRight") keyStep("in", 0.1);
        },
      }),
      h("div", {
        className: "mp4w-handle mp4w-handle--out",
        style: { left: `${percent(outSec)}%` },
        role: "slider",
        tabIndex: 0,
        "aria-label": t("timeline.out"),
        "aria-valuemin": 0,
        "aria-valuemax": Math.round(duration * 1000),
        "aria-valuenow": Math.round(outSec * 1000),
        onPointerDown: handleDown("out"),
        onKeyDown: (event) => {
          if (event.key === "ArrowLeft") keyStep("out", -0.1);
          else if (event.key === "ArrowRight") keyStep("out", 0.1);
        },
      }),
    );
  }

  /* ---------------------------------------------------------------- *
   * Workbench main panel
   * ---------------------------------------------------------------- */

  function WorkbenchPanel() {
    useLocaleRevision();

    const [file, setFile] = useCachedState("file", null);
    const [media, setMedia] = useCachedState("media", null);
    const [info, setInfo] = useCachedState("info", null);
    const [videoUrl, setVideoUrl] = useCachedState("videoUrl", null);
    const [inSec, setInSec] = useCachedState("inSec", 0);
    const [outSec, setOutSec] = useCachedState("outSec", 0);
    const [segments, setSegments] = useCachedState("segments", []);
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);
    const [playhead, setPlayhead] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [busy, setBusy] = useState(null);
    const [status, setStatus] = useState(null);
    const [dragging, setDragging] = useState(null);
    const [dragActive, setDragActive] = useState(false);
    const [previewError, setPreviewError] = useState(false);

    const videoRef = useRef(null);
    const barRef = useRef(null);
    const inputRef = useRef(null);
    const downloadRef = useRef(null);
    const segmentSeq = useRef(cache.segmentSeq || 0);
    const loadSeq = useRef(0);

    const duration = info ? info.duration : 0;

    // Smooth playhead while playing.
    useEffect(() => {
      if (!playing) return undefined;
      let frame = 0;
      const loop = () => {
        const video = videoRef.current;
        if (video) setPlayhead(video.currentTime);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(frame);
    }, [playing]);

    // Timeline drag (window level so the pointer may leave the handle).
    useEffect(() => {
      if (!dragging) return undefined;
      const move = (event) => {
        const rect = barRef.current && barRef.current.getBoundingClientRect();
        if (!rect || !rect.width) return;
        const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        const seconds = ratio * duration;
        if (dragging === "in") {
          setInSec(clamp(seconds, 0, Math.max(0, outSec - 0.05)));
        } else if (dragging === "out") {
          setOutSec(clamp(seconds, Math.min(duration, inSec + 0.05), duration));
        } else {
          seekTo(seconds);
        }
      };
      const up = () => setDragging(null);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      return () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dragging, duration, inSec, outSec]);

    const seekTo = useCallback(
      (seconds) => {
        const video = videoRef.current;
        const max = duration || (video && Number.isFinite(video.duration) ? video.duration : 0);
        const target = clamp(seconds, 0, max);
        if (video) {
          try {
            video.currentTime = target;
          } catch {
            /* ignore an out-of-range seek */
          }
        }
        setPlayhead(target);
      },
      [duration],
    );

    const togglePlay = useCallback(() => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        const promise = video.play();
        if (promise && typeof promise.catch === "function") promise.catch(() => {});
      } else {
        video.pause();
      }
    }, []);

    const loadFile = useCallback(async (candidate) => {
      if (!candidate) return;
      const requestId = loadSeq.current + 1;
      loadSeq.current = requestId;
      const looksMp4 = /\.mp4$/i.test(candidate.name || "") || candidate.type === "video/mp4";
      if (!looksMp4) {
        setError({ code: "notMp4", detail: candidate.name });
        return;
      }
      if (candidate.size > 1.8 * 1024 * 1024 * 1024) {
        setError({ code: "tooLarge", detail: candidate.name });
        return;
      }
      setLoading(true);
      setError(null);
      setStatus(null);
      setPreviewError(false);
      try {
        const buffer = await candidate.arrayBuffer();
        if (loadSeq.current !== requestId) return;
        // Let the loading overlay paint before the synchronous parse below.
        await tick();
        if (loadSeq.current !== requestId) return;
        const result = inspectMp4(new Uint8Array(buffer));
        if (loadSeq.current !== requestId) return;
        if (!result.ok) {
          setError({
            code: result.code,
            detail: result.detail ? `${candidate.name}: ${result.detail}` : candidate.name,
          });
          return;
        }
        const nextUrl = URL.createObjectURL(candidate);
        if (cache.videoUrl) URL.revokeObjectURL(cache.videoUrl);
        setFile(candidate);
        setMedia(result.media);
        setInfo(result.info);
        setVideoUrl(nextUrl);
        setInSec(0);
        setOutSec(result.info.duration);
        setSegments([]);
        setPlayhead(0);
        setPlaying(false);
        setPreviewError(false);
        segmentSeq.current = 0;
        cache.segmentSeq = 0;
      } catch (err) {
        if (loadSeq.current !== requestId) return;
        setError({
          code: "readFailed",
          detail: err && err.message ? `${candidate.name}: ${err.message}` : candidate.name,
        });
      } finally {
        if (loadSeq.current === requestId) setLoading(false);
      }
    }, []);

    const pickFile = useCallback(() => {
      if (inputRef.current) inputRef.current.click();
    }, []);

    const errorText = useCallback(
      (code, detail) => {
        const key = `error.${code}`;
        const message = t(key);
        const text = message === key ? t("error.generic") : message;
        if (!detail) return text;
        return t("error.detail").replace("{message}", text).replace("{detail}", String(detail));
      },
      [t],
    );

    const addSegment = useCallback(() => {
      if (!info) return;
      const start = clamp(Math.min(inSec, outSec), 0, duration);
      const end = clamp(Math.max(inSec, outSec), 0, duration);
      if (end - start < 0.05) {
        setStatus({ kind: "error", text: t("segment.tooShort") });
        return;
      }
      segmentSeq.current += 1;
      cache.segmentSeq = segmentSeq.current;
      setSegments((previous) => previous.concat({ id: segmentSeq.current, start, end }));
      setStatus(null);
    }, [duration, inSec, outSec, info, t]);

    const removeSegment = useCallback((id) => {
      setSegments((previous) => previous.filter((segment) => segment.id !== id));
    }, []);

    const downloadFallback = useCallback((blob, name) => {
      const anchor = downloadRef.current;
      if (!anchor) return false;
      anchor.href = URL.createObjectURL(blob);
      anchor.download = name;
      anchor.click();
      const href = anchor.href;
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      return true;
    }, []);

    const segmentFileName = useCallback(
      (index) => {
        const suffix = t("segment.fileName").replace("{index}", String(index + 1));
        return `${fileNameBase(file)}-${suffix}.mp4`;
      },
      [file, t],
    );

    const exportOne = useCallback(
      async (segment, index) => {
        if (!media || busy) return;
        const name = segmentFileName(index);
        setStatus(null);
        let writable = null;
        try {
          if (typeof window.showSaveFilePicker === "function") {
            try {
              const handle = await window.showSaveFilePicker({
                suggestedName: name,
                types: [{ description: t("export.fileType"), accept: { "video/mp4": [".mp4"] } }],
              });
              writable = await handle.createWritable();
            } catch (pickerError) {
              if (pickerError && pickerError.name === "AbortError") return;
              // The picker is unavailable in this embedding; fall back to a download.
              writable = null;
            }
          }
          setBusy({ text: t("export.building") });
          await tick();
          const result = buildSegment(media, segment.start, segment.end);
          if (!result.ok) throw new Error(errorText(result.code, result.detail));
          const blob = new Blob([result.bytes], { type: "video/mp4" });
          if (writable) {
            setBusy({ text: t("export.writing") });
            await writable.write(blob);
            await writable.close();
            writable = null;
          } else if (!downloadFallback(blob, name)) {
            throw new Error(t("error.downloadFailed"));
          }
          setStatus({ kind: "ok", text: t("export.doneOne").replace("{name}", name) });
        } catch (err) {
          if (writable) {
            try {
              await writable.abort();
            } catch {
              /* ignore */
            }
          }
          if (err && err.name === "AbortError") return;
          setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
        } finally {
          setBusy(null);
          await tick();
        }
      },
      [busy, downloadFallback, errorText, media, segmentFileName, t],
    );

    const exportAll = useCallback(async () => {
      if (!media || !segments.length || busy) return;
      setStatus(null);
      let directory = null;
      if (typeof window.showDirectoryPicker === "function") {
        try {
          directory = await window.showDirectoryPicker({ mode: "readwrite" });
        } catch (pickerError) {
          if (pickerError && pickerError.name === "AbortError") return;
          directory = null;
        }
      }
      let saved = 0;
      try {
        for (let index = 0; index < segments.length; index += 1) {
          const segment = segments[index];
          const name = segmentFileName(index);
          setBusy({
            text: t("export.progress")
              .replace("{done}", String(index))
              .replace("{total}", String(segments.length)),
          });
          await tick();
          const result = buildSegment(media, segment.start, segment.end);
          if (!result.ok) throw new Error(errorText(result.code, result.detail));
          const blob = new Blob([result.bytes], { type: "video/mp4" });
          if (directory) {
            const handle = await directory.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            saved += 1;
          } else if (downloadFallback(blob, name)) {
            saved += 1;
            await new Promise((resolve) => setTimeout(resolve, 450));
          } else {
            break;
          }
        }
        if (saved === segments.length) {
          setStatus({ kind: "ok", text: t("export.doneAll").replace("{count}", String(saved)) });
        } else if (saved > 0) {
          setStatus({
            kind: "error",
            text: t("export.partial")
              .replace("{saved}", String(saved))
              .replace("{count}", String(segments.length)),
          });
        } else {
          setStatus({ kind: "error", text: t("error.downloadFailed") });
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
        setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
      } finally {
        setBusy(null);
        await tick();
      }
    }, [busy, downloadFallback, errorText, media, segmentFileName, segments, t]);

    const exportMerged = useCallback(async () => {
      if (!media || !segments.length || busy) return;
      const name = `${fileNameBase(file)}-${t("export.mergedName")}.mp4`;
      setStatus(null);
      let writable = null;
      try {
        if (typeof window.showSaveFilePicker === "function") {
          try {
            const handle = await window.showSaveFilePicker({
              suggestedName: name,
              types: [{ description: t("export.fileType"), accept: { "video/mp4": [".mp4"] } }],
            });
            writable = await handle.createWritable();
          } catch (pickerError) {
            if (pickerError && pickerError.name === "AbortError") return;
            writable = null;
          }
        }
        setBusy({ text: t("export.merging") });
        await tick();
        const result = buildMerged(
          media,
          segments.map((segment) => ({ start: segment.start, end: segment.end })),
        );
        if (!result.ok) throw new Error(errorText(result.code, result.detail));
        const blob = new Blob([result.bytes], { type: "video/mp4" });
        if (writable) {
          setBusy({ text: t("export.writing") });
          await writable.write(blob);
          await writable.close();
          writable = null;
        } else if (!downloadFallback(blob, name)) {
          throw new Error(t("error.downloadFailed"));
        }
        setStatus({
          kind: "ok",
          text: t("export.mergedDone")
            .replace("{name}", name)
            .replace("{count}", String(segments.length)),
        });
      } catch (err) {
        if (writable) {
          try {
            await writable.abort();
          } catch {
            /* ignore */
          }
        }
        if (err && err.name === "AbortError") return;
        setStatus({ kind: "error", text: err && err.message ? err.message : t("error.generic") });
      } finally {
        setBusy(null);
        await tick();
      }
    }, [busy, downloadFallback, errorText, file, media, segments, t]);

    const ticks = useMemo(() => {
      if (!media || !info) return "";
      const track = media.tracks.find((entry) => entry.handler === "vide");
      if (!track || !(info.duration > 0)) return "";
      const points = [];
      const stride = Math.max(1, Math.ceil(track.samples.length / 2000));
      for (let index = 0; index < track.samples.length; index += stride) {
        const sample = track.samples[index];
        if (!sample.sync) continue;
        const ratio = sample.dts / track.timescale / info.duration;
        if (ratio >= 0 && ratio <= 1) points.push(ratio * 1000);
      }
      if (!points.length) return "";
      return points.map((point) => `M${point.toFixed(1)} 0V40`).join(" ");
    }, [media, info]);

    const onTimelineDragStart = useCallback(
      (kind, value) => {
        const video = videoRef.current;
        if (video && !video.paused) video.pause();
        if (kind === "seek") {
          seekTo(value);
          setDragging("seek");
          return;
        }
        if (kind === "in") {
          if (typeof value === "number") setInSec(clamp(value, 0, Math.max(0, outSec - 0.05)));
          setDragging("in");
        } else if (kind === "out") {
          if (typeof value === "number") setOutSec(clamp(value, Math.min(duration, inSec + 0.05), duration));
          setDragging("out");
        }
      },
      [duration, inSec, outSec, seekTo],
    );

    const onTimelineNudge = useCallback(
      (kind, value) => {
        if (kind === "in") setInSec(clamp(value, 0, Math.max(0, outSec - 0.05)));
        else if (kind === "out") setOutSec(clamp(value, Math.min(duration, inSec + 0.05), duration));
        seekTo(value);
      },
      [duration, inSec, outSec, seekTo],
    );

    const setInPoint = useCallback(() => {
      setInSec(clamp(playhead, 0, Math.max(0, outSec - 0.05)));
      setStatus(null);
    }, [playhead, outSec]);

    const setOutPoint = useCallback(() => {
      setOutSec(clamp(playhead, Math.min(duration, inSec + 0.05), duration));
      setStatus(null);
    }, [duration, inSec, playhead]);

    // Shortcuts while this panel is the active main panel (I/O, Space).
    useEffect(() => {
      const handler = (event) => {
        if (event.defaultPrevented) return;
        const target = event.target;
        const tagName = target && target.tagName;
        if (
          tagName === "INPUT" ||
          tagName === "TEXTAREA" ||
          tagName === "SELECT" ||
          (target && target.isContentEditable)
        ) {
          return;
        }
        if (event.key === "i" || event.key === "I") {
          event.preventDefault();
          setInPoint();
          return;
        }
        if (event.key === "o" || event.key === "O") {
          event.preventDefault();
          setOutPoint();
          return;
        }
        if (event.key === " ") {
          const active = document.activeElement;
          const activeTag = active && active.tagName;
          if (activeTag === "BUTTON" || activeTag === "A" || activeTag === "INPUT") return;
          event.preventDefault();
          togglePlay();
        }
      };
      window.addEventListener("keydown", handler, true);
      return () => window.removeEventListener("keydown", handler, true);
    }, [setInPoint, setOutPoint, togglePlay]);

    const onDrop = useCallback(
      (event) => {
        event.preventDefault();
        setDragActive(false);
        const dropped = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (dropped) loadFile(dropped);
      },
      [loadFile],
    );

    const hiddenElements = [
      h("input", {
        ref: inputRef,
        key: "file-input",
        type: "file",
        accept: "video/mp4,.mp4",
        style: { display: "none" },
        onChange: (event) => {
          const chosen = event.target.files && event.target.files[0];
          if (chosen) loadFile(chosen);
          event.target.value = "";
        },
      }),
      h("a", { ref: downloadRef, key: "download-anchor", style: { display: "none" }, "aria-hidden": true }, ""),
    ];

    const metaChips = [];
    if (info) {
      metaChips.push(formatTimecode(info.duration));
      if (info.width && info.height) metaChips.push(`${info.width}×${info.height}`);
      if (info.codec) metaChips.push(describeCodec(info.codec));
      if (info.hasAudio) metaChips.push(describeCodec(info.audioCodec));
      if (info.fps > 0) metaChips.push(`${info.fps.toFixed(2)} fps`);
      metaChips.push(
        t("meta.tracks")
          .replace("{video}", String(info.videoTrackCount))
          .replace("{audio}", String(info.audioTrackCount)),
      );
      if (info.otherTrackCount > 0) {
        metaChips.push(t("meta.otherTracks").replace("{count}", String(info.otherTrackCount)));
      }
    }

    const selectionText = `${formatTimecode(inSec)} → ${formatTimecode(outSec)}`;

    return h(
      "section",
      { className: "mp4w-panel", "aria-label": t("title") },
        h(
          "header",
          { className: "mp4w-head" },
          h(
            "div",
            { className: "mp4w-head__titles" },
            h("div", { className: "mp4w-head__title" }, t("title")),
            h(
              "div",
              { className: "mp4w-head__sub", title: file ? file.name : "" },
              file ? file.name : t("subtitle"),
            ),
          ),
          busy ? h("div", { className: "mp4w-busy" }, h("span", { className: "mp4w-spinner" }), busy.text) : null,
          h(
            "div",
            { className: "mp4w-head__actions" },
            file
              ? h(
                  "button",
                  { type: "button", className: "mp4w-btn", onClick: pickFile, disabled: Boolean(busy) },
                  t("replace"),
                )
              : null,
          ),
        ),
        info
          ? h(
              "div",
              { className: "mp4w-meta" },
              metaChips.map((chip, index) => h("span", { className: "mp4w-chip", key: index }, chip)),
            )
          : null,
        status
          ? h(
              "div",
              { className: `mp4w-status mp4w-status--${status.kind}`, role: "status" },
              status.text,
            )
          : null,
        h(
          "div",
          { className: media ? "mp4w-body" : "mp4w-body mp4w-body--single" },
          h(
            "section",
            { className: "mp4w-stage" },
            h(
              "div",
              {
                className: `mp4w-video${media ? "" : " mp4w-video--empty"}${dragActive ? " mp4w-video--drop" : ""}`,
                onDragOver: (event) => {
                  event.preventDefault();
                  if (!dragActive) setDragActive(true);
                },
                onDragLeave: () => setDragActive(false),
                onDrop: onDrop,
              },
              media && videoUrl
                ? h("video", {
                    ref: videoRef,
                    className: "mp4w-video__el",
                    src: videoUrl,
                    playsInline: true,
                    preload: "auto",
                    onClick: togglePlay,
                    onPlay: () => setPlaying(true),
                    onPause: () => setPlaying(false),
                    onEnded: () => setPlaying(false),
                    onError: () => setPreviewError(true),
                    onTimeUpdate: (event) => {
                      if (!playing) setPlayhead(event.currentTarget.currentTime);
                    },
                    onLoadedMetadata: (event) => {
                      const element = event.currentTarget;
                      if (Number.isFinite(element.duration) && element.duration > 0 && info) {
                        // Keep the timeline length in sync with what the element can play.
                        if (Math.abs(element.duration - info.duration) > 0.2) {
                          setOutSec((previous) => Math.min(previous, element.duration));
                        }
                      }
                    },
                  })
                : h(
                    "div",
                    {
                      className: "mp4w-empty",
                      role: "button",
                      tabIndex: 0,
                      onClick: pickFile,
                      onKeyDown: (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          pickFile();
                        }
                      },
                    },
                    h("div", { className: "mp4w-empty__icon" }, icon("film", 40)),
                    h("div", { className: "mp4w-empty__title" }, t("empty.title")),
                    h("div", { className: "mp4w-empty__hint" }, t("empty.hint")),
                    h("span", { className: "mp4w-btn mp4w-btn--primary", "aria-hidden": "true" }, t("empty.pick")),
                  ),
              previewError
                ? h("div", { className: "mp4w-preview-note", role: "status" }, t("preview.unavailable"))
                : null,
              loading ? h("div", { className: "mp4w-loading" }, t("loading")) : null,
            ),
            error
              ? h(
                  "div",
                  { className: "mp4w-error", role: "alert" },
                  h("span", null, errorText(error.code, error.detail)),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--ghost",
                      onClick: () => setError(null),
                    },
                    t("dismiss"),
                  ),
                )
              : null,
            media
              ? h(
                  "div",
                  { className: "mp4w-transport" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-iconbtn mp4w-iconbtn--solid",
                      onClick: togglePlay,
                      title: playing ? t("pause") : t("play"),
                      "aria-label": playing ? t("pause") : t("play"),
                    },
                    icon(playing ? "pause" : "play", 16),
                  ),
                  h(
                    "span",
                    { className: "mp4w-clock" },
                    formatTimecode(playhead),
                    h("span", { className: "mp4w-clock__sep" }, "/"),
                    formatTimecode(duration),
                  ),
                  h("span", { className: "mp4w-selection" }, selectionText),
                  h(
                    "div",
                    { className: "mp4w-transport__actions" },
                    h(
                      "button",
                      {
                        type: "button",
                        className: "mp4w-btn mp4w-btn--ghost",
                        onClick: setInPoint,
                        title: t("setInHint"),
                      },
                      icon("in", 14),
                      t("setIn"),
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        className: "mp4w-btn mp4w-btn--ghost",
                        onClick: setOutPoint,
                        title: t("setOutHint"),
                      },
                      icon("out", 14),
                      t("setOut"),
                    ),
                  ),
                )
              : null,
            media
              ? h(
                  "div",
                  { className: "mp4w-timeline-wrap" },
                  h(Timeline, {
                    barRef,
                    duration,
                    inSec,
                    outSec,
                    playhead,
                    ticks,
                    onDragStart: onTimelineDragStart,
                    onNudge: onTimelineNudge,
                  }),
                  h(
                    "div",
                    { className: "mp4w-timeline-legend" },
                    h("span", null, t("timeline.in"), " ", formatTimecode(inSec)),
                    h("span", null, t("timeline.out"), " ", formatTimecode(outSec)),
                  ),
                )
              : null,
          ),
          media
            ? h(
                "aside",
                { className: "mp4w-side" },
                h(
                  "div",
                  { className: "mp4w-side__head" },
                  h("span", { className: "mp4w-side__title" }, t("segments.title")),
                  h("span", { className: "mp4w-side__count" }, String(segments.length)),
                ),
                segments.length
                  ? h(
                      "ul",
                      { className: "mp4w-segments" },
                      segments.map((segment, index) =>
                        h(
                          "li",
                          { className: "mp4w-seg", key: segment.id },
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-seg__main",
                              onClick: () => seekTo(segment.start),
                              title: t("segment.preview"),
                            },
                            h("span", { className: "mp4w-seg__name" }, t("segment.name").replace("{index}", String(index + 1))),
                            h(
                              "span",
                              { className: "mp4w-seg__range" },
                              `${formatTimecode(segment.start)} → ${formatTimecode(segment.end)}`,
                            ),
                            h(
                              "span",
                              { className: "mp4w-seg__len" },
                              t("segment.length").replace("{duration}", formatTimecode(segment.end - segment.start)),
                            ),
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-iconbtn",
                              title: t("segment.export"),
                              "aria-label": t("segment.export"),
                              disabled: Boolean(busy),
                              onClick: () => exportOne(segment, index),
                            },
                            icon("download", 15),
                          ),
                          h(
                            "button",
                            {
                              type: "button",
                              className: "mp4w-iconbtn",
                              title: t("segment.remove"),
                              "aria-label": t("segment.remove"),
                              disabled: Boolean(busy),
                              onClick: () => removeSegment(segment.id),
                            },
                            icon("trash", 15),
                          ),
                        ),
                      ),
                    )
                  : h(
                      "div",
                      { className: "mp4w-segments-empty" },
                      h("div", { className: "mp4w-segments-empty__title" }, t("segments.empty")),
                      h("div", { className: "mp4w-segments-empty__hint" }, t("segments.hint")),
                    ),
                h(
                  "div",
                  { className: "mp4w-side__footer" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--primary mp4w-btn--wide",
                      disabled: Boolean(busy),
                      onClick: addSegment,
                      title: t("segment.addHint"),
                    },
                    icon("plus", 14),
                    t("segment.add"),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--wide",
                      disabled: Boolean(busy) || !segments.length,
                      onClick: exportMerged,
                      title: t("export.mergeHint"),
                    },
                    icon("film", 14),
                    t("export.merge").replace("{count}", String(segments.length)),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      className: "mp4w-btn mp4w-btn--wide",
                      disabled: Boolean(busy) || !segments.length,
                      onClick: exportAll,
                    },
                    icon("download", 14),
                    t("export.all").replace("{count}", String(segments.length)),
                  ),
                  h("div", { className: "mp4w-note" }, t("note.merge")),
                  h("div", { className: "mp4w-note" }, t("note.lossless")),
                ),
              )
            : null,
        ),
      hiddenElements,
    );
  }

  return { PanelIcon, WorkbenchPanel };
}


/*!
 * mp4-workbench client entry: locale dictionaries, stylesheet, and slot registrations.
 * Inlined with src/core.js and src/ui.js by build.mjs.
 */

const NS = "mp4.workbench";

const dicts = {
  zh: {
    open: "快剪辑",
    "open.short": "快剪辑",
    title: "快剪辑",
    subtitle: "导入一个 MP4，标记分段并导出",
    close: "关闭",
    replace: "更换文件",
    "empty.title": "把 MP4 拖到这里",
    "empty.hint": "单轨时间线：一次处理一个 MP4 文件，视频与音轨一起保留；剪切无损，不重新编码。",
    "empty.pick": "选择 MP4 文件",
    loading: "正在解析文件…",
    dismiss: "关闭提示",
    play: "播放",
    pause: "暂停",
    setIn: "入点",
    setOut: "出点",
    setInHint: "把当前播放位置设为片段起点（快捷键 I）",
    setOutHint: "把当前播放位置设为片段终点（快捷键 O）",
    "timeline.in": "入点",
    "timeline.out": "出点",
    "timeline.ticks": "竖线是关键帧位置；无损剪切会从入点之前最近的关键帧开始取数据",
    "preview.unavailable": "浏览器无法预览这个编码，但导出仍然是无损的",
    "segments.title": "片段",
    "segments.empty": "还没有片段",
    "segments.hint": "在时间线上拖动入点/出点，或按 I/O 标记，再点“添加片段”。",
    "segment.add": "添加片段",
    "segment.addHint": "把当前选区加入片段列表",
    "segment.name": "片段 {index}",
    "segment.length": "时长 {duration}",
    "segment.fileName": "片段{index}",
    "segment.preview": "在预览中定位到片段起点",
    "segment.export": "导出这个片段",
    "segment.remove": "移除片段",
    "segment.tooShort": "片段太短：至少 0.05 秒",
    "export.all": "导出全部（{count}）",
    "export.merge": "合并导出（{count}）",
    "export.mergeHint": "按片段列表顺序合并成一个 MP4",
    "export.merging": "正在合并片段…",
    "export.mergedName": "合并",
    "export.mergedDone": "已合并导出 {name}（共 {count} 段）",
    "export.building": "正在生成片段…",
    "export.writing": "正在写入文件…",
    "export.progress": "正在导出 {done}/{total}…",
    "export.doneOne": "已导出 {name}",
    "export.doneAll": "已导出 {count} 个片段",
    "export.partial": "只保存了 {saved}/{count} 个片段，浏览器拦截了其余下载",
    "export.fileType": "MP4 视频",
    "note.lossless": "无损剪切：直接复制原始音视频样本，不重新编码；起点会回退到最近关键帧，播放从所选入点开始。",
    "note.merge": "合并导出：按列表顺序拼成一个 MP4，片段顺序与切点都保留，不重新编码。",
    "meta.tracks": "视频 {video} · 音频 {audio}",
    "meta.otherTracks": "其他轨道 {count}",
    "error.notMp4": "这不是 MP4 文件",
    "error.fragmented": "暂不支持分片（fragmented）MP4，请先转换为普通 MP4",
    "error.noMoov": "MP4 缺少 moov 信息，文件可能不完整",
    "error.noTrack": "没有找到可用的音视频轨道",
    "error.corrupt": "MP4 结构损坏，无法读取",
    "error.emptyDuration": "视频时长为 0",
    "error.emptyRange": "选区为空",
    "error.noMedia": "还没有导入文件",
    "error.tooLarge": "文件太大（超过 1.8 GB），请先分割后再导入",
    "error.buildFailed": "生成片段失败",
    "error.downloadFailed": "下载被浏览器拦截，未能保存文件",
    "error.readFailed": "读取文件失败",
    "error.detail": "{message}（{detail}）",
    "error.generic": "操作失败",
  },
  en: {
    open: "Quick cut",
    "open.short": "Quick cut",
    title: "Quick cut",
    subtitle: "Import one MP4, mark segments, and export",
    close: "Close",
    replace: "Replace file",
    "empty.title": "Drop an MP4 here",
    "empty.hint": "Single-track timeline: one MP4 at a time; its video and audio tracks are kept together. Cuts are lossless and never re-encoded.",
    "empty.pick": "Choose MP4 file",
    loading: "Reading the file…",
    dismiss: "Dismiss",
    play: "Play",
    pause: "Pause",
    setIn: "In",
    setOut: "Out",
    setInHint: "Set the segment start to the playhead (shortcut I)",
    setOutHint: "Set the segment end to the playhead (shortcut O)",
    "timeline.in": "In",
    "timeline.out": "Out",
    "timeline.ticks": "Vertical lines are keyframes; a lossless cut starts from the closest keyframe before the in point",
    "preview.unavailable": "This browser cannot preview this codec, but export stays lossless",
    "segments.title": "Segments",
    "segments.empty": "No segments yet",
    "segments.hint": "Drag the in/out handles or press I/O, then choose Add segment.",
    "segment.add": "Add segment",
    "segment.addHint": "Add the current range to the segment list",
    "segment.name": "Segment {index}",
    "segment.length": "Length {duration}",
    "segment.fileName": "segment-{index}",
    "segment.preview": "Seek the preview to this segment",
    "segment.export": "Export this segment",
    "segment.remove": "Remove segment",
    "segment.tooShort": "Segment too short: at least 0.05 s",
    "export.all": "Export all ({count})",
    "export.merge": "Merge ({count})",
    "export.mergeHint": "Merge the segments into one MP4, in list order",
    "export.merging": "Merging the segments…",
    "export.mergedName": "merged",
    "export.mergedDone": "Merged into {name} ({count} segments)",
    "export.building": "Building the segment…",
    "export.writing": "Writing the file…",
    "export.progress": "Exporting {done}/{total}…",
    "export.doneOne": "Exported {name}",
    "export.doneAll": "Exported {count} segments",
    "export.partial": "Saved only {saved}/{count} segments; the browser blocked the other downloads",
    "export.fileType": "MP4 video",
    "note.lossless": "Lossless cut: original samples are copied, never re-encoded. The start falls back to the nearest keyframe and playback begins at the chosen in point.",
    "note.merge": "Merged export: one MP4 in list order; segment order and exact cuts are kept without re-encoding.",
    "meta.tracks": "Video {video} · Audio {audio}",
    "meta.otherTracks": "Other tracks {count}",
    "error.notMp4": "That file is not an MP4",
    "error.fragmented": "Fragmented MP4 is not supported yet; convert it to a regular MP4 first",
    "error.noMoov": "The MP4 has no moov box; the file may be incomplete",
    "error.noTrack": "No usable audio or video track was found",
    "error.corrupt": "The MP4 structure is damaged and cannot be read",
    "error.emptyDuration": "The video duration is zero",
    "error.emptyRange": "The selected range is empty",
    "error.noMedia": "No file has been imported",
    "error.tooLarge": "The file is too large (over 1.8 GB); split it before importing",
    "error.buildFailed": "Building the segment failed",
    "error.downloadFailed": "The browser blocked the download, so the file was not saved",
    "error.readFailed": "Reading the file failed",
    "error.detail": "{message} ({detail})",
    "error.generic": "The operation failed",
  },
};

const CSS = `
.mp4w-panel{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-family:inherit;font-size:13px;line-height:1.45}
.mp4w-panel-icon{display:block}
.mp4w-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.mp4w-head__titles{flex:1;min-width:0}
.mp4w-head__title{font-size:14px;font-weight:600}
.mp4w-head__sub{margin-top:2px;font-size:12px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mp4w-head__actions{display:flex;align-items:center;gap:8px;flex:none}
.mp4w-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease,opacity .12s ease}
.mp4w-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2)}
.mp4w-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-btn:disabled{opacity:.45;cursor:default}
.mp4w-btn--primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-bg-base);font-weight:600}
.mp4w-btn--primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);opacity:.88;border-color:transparent}
.mp4w-btn--ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.mp4w-btn--ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.mp4w-btn--wide{width:100%}
.mp4w-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}
.mp4w-iconbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.mp4w-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-iconbtn:disabled{opacity:.4;cursor:default}
.mp4w-iconbtn--solid{width:32px;height:32px;border-radius:50%;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.mp4w-iconbtn--solid:hover:not(:disabled){background:var(--dsw-alias-brand-primary);opacity:.88;color:var(--dsw-alias-bg-base)}
.mp4w-meta{display:flex;flex-wrap:wrap;gap:6px;padding:10px 18px 0}
.mp4w-chip{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.mp4w-status{margin:10px 18px 0;padding:8px 12px;border-radius:8px;font-size:12px}
.mp4w-status--ok{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);color:var(--dsw-alias-state-success-primary)}
.mp4w-status--error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.mp4w-busy{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.mp4w-spinner{width:12px;height:12px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:mp4w-spin .8s linear infinite}
@keyframes mp4w-spin{to{transform:rotate(360deg)}}
.mp4w-body{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px}
.mp4w-body--single{grid-template-columns:minmax(0,1fr)}
.mp4w-stage{min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;padding:14px 16px 16px}
.mp4w-video{position:relative;flex:1;min-height:180px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:#000;overflow:hidden}
.mp4w-video--empty{background:var(--dsw-alias-bg-layer-1);border:1px dashed var(--dsw-alias-border-l2)}
.mp4w-video--drop{outline:2px dashed var(--dsw-alias-brand-primary);outline-offset:-6px}
.mp4w-video__el{display:block;max-width:100%;max-height:100%;width:auto;height:auto;cursor:pointer}
.mp4w-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary);cursor:pointer;border-radius:10px}
.mp4w-empty:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-4px}
.mp4w-empty__icon{opacity:.75}
.mp4w-empty__title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-empty__hint{max-width:380px;font-size:12px}
.mp4w-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--dsw-alias-bg-base) 72%,transparent);font-size:12px;color:var(--dsw-alias-label-secondary)}
.mp4w-preview-note{position:absolute;left:10px;right:10px;bottom:10px;padding:6px 10px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 92%,transparent);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.4;text-align:center;pointer-events:none}
.mp4w-error{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary);font-size:12px}
.mp4w-error span{flex:1;min-width:0}
.mp4w-transport{display:flex;align-items:center;gap:10px}
.mp4w-clock{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-clock__sep{margin:0 4px;opacity:.6}
.mp4w-selection{padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-transport__actions{margin-left:auto;display:flex;gap:6px}
.mp4w-timeline-wrap{display:flex;flex-direction:column;gap:6px}
.mp4w-timeline{position:relative;height:44px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);cursor:pointer;touch-action:none;user-select:none;overflow:hidden}
.mp4w-ticks{position:absolute;inset:0;width:100%;height:100%;color:var(--dsw-alias-label-secondary);opacity:.35;pointer-events:none}
.mp4w-ticks path{stroke:currentColor;stroke-width:1;fill:none}
.mp4w-timeline__selection{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent);border-left:2px solid var(--dsw-alias-brand-primary);border-right:2px solid var(--dsw-alias-brand-primary);pointer-events:none}
.mp4w-timeline__playhead{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--dsw-alias-label-primary);opacity:.85;pointer-events:none}
.mp4w-handle{position:absolute;top:50%;width:14px;height:34px;margin-left:-7px;transform:translateY(-50%);display:flex;align-items:center;justify-content:center;border-radius:7px;background:var(--dsw-alias-brand-primary);box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:ew-resize}
.mp4w-handle::after{content:"";width:2px;height:14px;border-radius:1px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 70%,transparent)}
.mp4w-handle:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}
.mp4w-timeline-legend{display:flex;justify-content:space-between;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-side{min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.mp4w-side__head{display:flex;align-items:center;justify-content:space-between;padding:14px 14px 8px}
.mp4w-side__title{font-size:12px;font-weight:600}
.mp4w-side__count{padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:11px;color:var(--dsw-alias-label-secondary)}
.mp4w-segments{flex:1;min-height:0;list-style:none;margin:0;padding:4px 10px 10px;overflow-y:auto;display:flex;flex-direction:column;gap:6px}
.mp4w-seg{display:flex;align-items:center;gap:4px;padding:6px 6px 6px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.mp4w-seg:hover{border-color:var(--dsw-alias-border-l2)}
.mp4w-seg__main{flex:1;min-width:0;display:grid;grid-template-columns:1fr auto;grid-template-areas:"name len" "range range";gap:2px 8px;padding:2px 4px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.mp4w-seg__main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mp4w-seg__name{grid-area:name;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-seg__len{grid-area:len;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mp4w-seg__range{grid-area:range;font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mp4w-segments-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:20px;text-align:center;color:var(--dsw-alias-label-secondary)}
.mp4w-segments-empty__title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.mp4w-segments-empty__hint{max-width:240px;font-size:12px}
.mp4w-side__footer{display:flex;flex-direction:column;gap:8px;padding:12px 14px 14px;border-top:1px solid var(--dsw-alias-border-l1)}
.mp4w-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
@media (max-width:880px){.mp4w-body{grid-template-columns:minmax(0,1fr)}.mp4w-side{border-left:0;border-top:1px solid var(--dsw-alias-border-l1);max-height:42%}}
@media (prefers-reduced-motion:reduce){.mp4w-spinner{animation:none}.mp4w-btn{transition:none}}
`;

function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, dicts), "mp4-workbench: dictionaries");
  const t = ctx.locale.bind(NS);
  ctx.effect(() => {
    const element = document.createElement("style");
    element.setAttribute("data-plugin", "@local/mp4-workbench");
    element.textContent = CSS;
    document.head.appendChild(element);
    return () => element.remove();
  }, "mp4-workbench: styles");
  const ui = createWorkbenchUI({ React, h, t, locale: ctx.locale });
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      { name: "sidebar.panellist", id: "mp4-workbench", order: 35, label: () => t("open.short") },
      ui.PanelIcon,
    ),
  );
  ctx.slots.inject("main", () =>
    ctx.slots.register({ name: "main", key: "mp4-workbench" }, ui.WorkbenchPanel),
  );
}


    return { inject: ["slots", "locale"], apply };
  },
});
