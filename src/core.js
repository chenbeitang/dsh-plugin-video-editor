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

export function inspectMp4(buffer) {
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

export function buildSegment(media, startSeconds, endSeconds) {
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
export function buildMerged(media, ranges) {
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

export function formatTimecode(seconds) {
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

export function describeCodec(codec) {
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
