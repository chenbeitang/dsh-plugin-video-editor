/**
 * Synthetic MP4 fixture used by the core tests.
 *
 * The writer here is intentionally independent from src/core.js: the test
 * exercises parsing and remuxing against a known file layout.
 *
 * Layout: ftyp | mdat | moov, two tracks (video avc1, audio mp4a), explicit
 * sample tables, keyframe every 30 video samples, composition offsets, and a
 * real chunk mapping (video: 10 samples/chunk, audio: 8 samples/chunk).
 */

function u16(value) {
  return new Uint8Array([(value >>> 8) & 0xff, value & 0xff]);
}

function u32(value) {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function u64(value) {
  const out = new Uint8Array(8);
  const hi = Math.floor(value / 4294967296);
  const lo = value % 4294967296;
  out.set(u32(hi), 0);
  out.set(u32(lo), 4);
  return out;
}

function fourcc(type) {
  return new Uint8Array([0, 1, 2, 3].map((i) => type.charCodeAt(i)));
}

function concat(parts) {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function box(type, parts) {
  const body = concat(parts);
  return concat([u32(body.length + 8), fourcc(type), body]);
}

function fullBox(type, version, flags, parts) {
  return box(type, [new Uint8Array([version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff])].concat(parts));
}

const UNITY_MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
]);

function sampleData(trackTag, index, size) {
  const out = new Uint8Array(size);
  out[0] = trackTag & 0xff;
  out[1] = index & 0xff;
  out[2] = (index >>> 8) & 0xff;
  out[3] = (size >>> 8) & 0xff;
  out[4] = size & 0xff;
  for (let i = 5; i < size; i += 1) out[i] = (trackTag * 31 + index * 7 + i) & 0xff;
  return out;
}

function buildVisualSampleEntry(width, height) {
  return box("avc1", [
    new Uint8Array(6),
    u16(1), // data_reference_index
    u16(0), u16(0), u32(0), u32(0), u32(0),
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x0018),
    u16(0xffff),
    box("avcC", [new Uint8Array([1, 0x64, 0x00, 0x1f, 0xff, 0xe0, 0x00, 0x00])]),
  ]);
}

function buildEsds() {
  const decoderSpecificInfo = new Uint8Array([0x05, 0x02, 0x12, 0x10]);
  const decoderConfig = concat([
    new Uint8Array([0x04, 0x11, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    decoderSpecificInfo,
  ]);
  const slConfig = new Uint8Array([0x06, 0x01, 0x02]);
  const esContent = concat([new Uint8Array([0, 0, 0]), decoderConfig, slConfig]);
  const esDescriptor = concat([new Uint8Array([0x03, esContent.length]), esContent]);
  return fullBox("esds", 0, 0, [esDescriptor]);
}

function buildAudioSampleEntry() {
  return box("mp4a", [
    new Uint8Array(6),
    u16(1),
    u32(0), u32(0),
    u16(2), u16(16),
    u32(0),
    u32(0x00010000),
    buildEsds(),
  ]);
}

function buildTrak(options) {
  const video = options.handler === "vide";
  return box("trak", [
    fullBox("tkhd", 0, 7, [
      u32(0), u32(0),
      u32(options.trackId),
      u32(0),
      u32(options.durationMovie),
      u32(0), u32(0),
      u16(0), u16(0),
      video ? u16(0) : u16(0x0100),
      u16(0),
      UNITY_MATRIX,
      u32(video ? options.width * 65536 : 0),
      u32(video ? options.height * 65536 : 0),
    ]),
    options.edts || new Uint8Array(0),
    box("mdia", [
      fullBox("mdhd", 0, 0, [
        u32(0), u32(0),
        u32(options.timescale),
        u32(options.mediaDuration),
        u16(0x55c4),
        u16(0),
      ]),
      fullBox("hdlr", 0, 0, [
        u32(0),
        fourcc(options.handler),
        u32(0), u32(0), u32(0),
        new Uint8Array([...Buffer.from(video ? "VideoHandler" : "SoundHandler"), 0]),
      ]),
      box("minf", [
        video
          ? fullBox("vmhd", 0, 1, [u16(0), u16(0), u16(0), u16(0)])
          : fullBox("smhd", 0, 0, [u16(0), u16(0)]),
        box("dinf", [fullBox("dref", 0, 0, [u32(1), fullBox("url ", 0, 1, [])])]),
        options.stbl,
      ]),
    ]),
  ]);
}

function buildStbl(options) {
  const sizes = options.sizes;
  const offsets = options.chunkOffsets;
  const chunkSamples = options.samplesPerChunk;

  const stsd = fullBox("stsd", 0, 0, [u32(1), options.sampleEntry]);

  const sttsRuns = [];
  for (const sample of options.samples) {
    const last = sttsRuns[sttsRuns.length - 1];
    if (last && last.delta === sample.dur) last.count += 1;
    else sttsRuns.push({ count: 1, delta: sample.dur });
  }
  const stts = fullBox("stts", 0, 0, [u32(sttsRuns.length), ...sttsRuns.flatMap((run) => [u32(run.count), u32(run.delta)])]);

  const cttsRuns = [];
  for (const sample of options.samples) {
    const last = cttsRuns[cttsRuns.length - 1];
    if (last && last.value === sample.cts) last.count += 1;
    else cttsRuns.push({ count: 1, value: sample.cts });
  }
  const ctts = options.writeCtts
    ? fullBox("ctts", 0, 0, [u32(cttsRuns.length), ...cttsRuns.flatMap((run) => [u32(run.count), u32(run.value)])])
    : new Uint8Array(0);

  const sync = [];
  options.samples.forEach((sample, index) => {
    if (sample.sync) sync.push(u32(index + 1));
  });
  const stss = options.writeStss ? fullBox("stss", 0, 0, [u32(sync.length), ...sync]) : new Uint8Array(0);

  const stscParts = [u32(chunkSamples.length)];
  chunkSamples.forEach((count, index) => {
    stscParts.push(u32(index + 1), u32(count), u32(1));
  });
  const stsc = fullBox("stsc", 0, 0, stscParts);

  const stsz = fullBox("stsz", 0, 0, [u32(0), u32(sizes.length), ...sizes.map((size) => u32(size))]);
  const stco = fullBox("stco", 0, 0, [u32(offsets.length), ...offsets.map((offset) => u32(offset))]);

  return box("stbl", [stsd, stts, ctts, stss, stsc, stsz, stco]);
}

/**
 * @param {object} [options]
 * @param {number} [options.editMediaTime] media_time of the video edit list (media units)
 */
export function makeFixture(options = {}) {
  const videoCount = 300;
  const audioCount = 469;
  const videoTimescale = 30000;
  const audioTimescale = 48000;
  const videoDur = 1000;
  const audioDur = 1024;
  const width = 640;
  const height = 360;
  const movieTimescale = 1000;

  const videoSamples = [];
  const videoSizes = [];
  for (let i = 0; i < videoCount; i += 1) {
    const size = i % 30 === 0 ? 1200 + i : 300 + (i % 17);
    videoSizes.push(size);
    videoSamples.push({
      dts: i * videoDur,
      dur: videoDur,
      cts: i % 4 === 0 ? 1001 : 0,
      sync: i % 30 === 0,
      size,
    });
  }
  const audioSamples = [];
  const audioSizes = [];
  for (let i = 0; i < audioCount; i += 1) {
    const size = 200 + (i % 5);
    audioSizes.push(size);
    audioSamples.push({ dts: i * audioDur, dur: audioDur, cts: 0, sync: true, size });
  }

  const ftyp = box("ftyp", [fourcc("mp42"), u32(0), fourcc("mp42"), fourcc("isom"), fourcc("avc1")]);
  const mdatHeader = 8;
  const dataStart = ftyp.length + mdatHeader;

  const videoOffsets = [];
  let cursor = dataStart;
  for (let i = 0; i < videoCount; i += 1) {
    videoOffsets.push(cursor);
    cursor += videoSizes[i];
  }
  const videoDataSize = cursor - dataStart;
  const audioOffsets = [];
  for (let i = 0; i < audioCount; i += 1) {
    audioOffsets.push(cursor);
    cursor += audioSizes[i];
  }
  const totalDataSize = cursor - dataStart;

  const videoChunks = [];
  const videoChunkOffsets = [];
  const videoChunkCounts = [];
  for (let i = 0; i < videoCount; i += 10) {
    videoChunkOffsets.push(videoOffsets[i]);
    videoChunkCounts.push(Math.min(10, videoCount - i));
  }
  const audioChunkOffsets = [];
  const audioChunkCounts = [];
  for (let i = 0; i < audioCount; i += 8) {
    audioChunkOffsets.push(audioOffsets[i]);
    audioChunkCounts.push(Math.min(8, audioCount - i));
  }

  const videoStbl = buildStbl({
    sampleEntry: buildVisualSampleEntry(width, height),
    samples: videoSamples,
    sizes: videoSizes,
    chunkOffsets: videoChunkOffsets,
    samplesPerChunk: videoChunkCounts,
    writeCtts: true,
    writeStss: true,
  });
  const audioStbl = buildStbl({
    sampleEntry: buildAudioSampleEntry(),
    samples: audioSamples,
    sizes: audioSizes,
    chunkOffsets: audioChunkOffsets,
    samplesPerChunk: audioChunkCounts,
    writeCtts: false,
    writeStss: false,
  });

  const editMediaTime = Number.isFinite(options.editMediaTime) ? options.editMediaTime : 0;
  const videoEdts =
    editMediaTime > 0
      ? box("edts", [
          fullBox("elst", 0, 0, [u32(1), u32(10000), u32(editMediaTime), u16(1), u16(0)]),
        ])
      : new Uint8Array(0);

  const videoDurationMovie = Math.round((videoCount * videoDur) / videoTimescale * movieTimescale);
  const audioDurationMovie = Math.round((audioCount * audioDur) / audioTimescale * movieTimescale);
  const movieDuration = Math.max(videoDurationMovie, audioDurationMovie);

  const moov = box("moov", [
    fullBox("mvhd", 0, 0, [
      u32(0), u32(0),
      u32(movieTimescale),
      u32(movieDuration),
      u32(0x00010000),
      u16(0x0100),
      u16(0),
      u32(0), u32(0),
      UNITY_MATRIX,
      u32(0), u32(0), u32(0), u32(0), u32(0), u32(0),
      u32(3),
    ]),
    buildTrak({
      handler: "vide",
      trackId: 1,
      timescale: videoTimescale,
      mediaDuration: videoCount * videoDur,
      durationMovie: videoDurationMovie,
      width,
      height,
      stbl: videoStbl,
      edts: videoEdts,
    }),
    buildTrak({
      handler: "soun",
      trackId: 2,
      timescale: audioTimescale,
      mediaDuration: audioCount * audioDur,
      durationMovie: audioDurationMovie,
      width: 0,
      height: 0,
      stbl: audioStbl,
    }),
  ]);

  const mdat = concat([u32(totalDataSize + 8), fourcc("mdat"), (() => {
    const parts = [];
    for (let i = 0; i < videoCount; i += 1) parts.push(sampleData(1, i, videoSizes[i]));
    for (let i = 0; i < audioCount; i += 1) parts.push(sampleData(2, i, audioSizes[i]));
    return concat(parts);
  })()]);

  const bytes = concat([ftyp, mdat, moov]);
  if (bytes.length !== dataStart + totalDataSize + moov.length) {
    throw new Error("fixture length mismatch");
  }

  return {
    bytes,
    ftypLength: ftyp.length,
    dataStart,
    totalDataSize,
    movieTimescale,
    durationSec: movieDuration / movieTimescale,
    video: {
      trackId: 1,
      timescale: videoTimescale,
      count: videoCount,
      sizes: videoSizes,
      samples: videoSamples.map((sample, index) => ({
        ...sample,
        offset: videoOffsets[index],
        bytes: sampleData(1, index, sample.size),
      })),
      durationSec: (videoCount * videoDur) / videoTimescale,
    },
    audio: {
      trackId: 2,
      timescale: audioTimescale,
      count: audioCount,
      sizes: audioSizes,
      samples: audioSamples.map((sample, index) => ({
        ...sample,
        offset: audioOffsets[index],
        bytes: sampleData(2, index, sample.size),
      })),
      durationSec: (audioCount * audioDur) / audioTimescale,
    },
    editMediaTime,
  };
}
