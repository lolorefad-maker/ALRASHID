// Minimal MP4 writer for the Content Studio: one H.264 video track + one AAC audio track, "fast start"
// (moov before mdat — what Instagram / Facebook ask for), no fragments, no edit lists.
// Input: the EncodedVideoChunk / EncodedAudioChunk objects WebCodecs produces + their decoder descriptions.

const enc = new TextEncoder();
class W {
  constructor() { this.parts = []; this.len = 0; }
  u8(v) { this.parts.push(Uint8Array.of(v & 255)); this.len += 1; return this; }
  u16(v) { this.parts.push(Uint8Array.of((v >>> 8) & 255, v & 255)); this.len += 2; return this; }
  u24(v) { this.parts.push(Uint8Array.of((v >>> 16) & 255, (v >>> 8) & 255, v & 255)); this.len += 3; return this; }
  u32(v) { this.parts.push(Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)); this.len += 4; return this; }
  i32(v) { return this.u32(v >>> 0); }
  str(s) { const b = enc.encode(s); this.parts.push(b); this.len += b.length; return this; }
  bytes(b) { const u = b instanceof Uint8Array ? b : new Uint8Array(b); this.parts.push(u); this.len += u.length; return this; }
  zeros(n) { this.parts.push(new Uint8Array(n)); this.len += n; return this; }
  out() { const o = new Uint8Array(this.len); let p = 0; for (const x of this.parts) { o.set(x, p); p += x.length; } return o; }
}
const box = (type, ...children) => {
  const body = new W(); for (const c of children) if (c) body.bytes(c);
  const b = body.out();
  return new W().u32(8 + b.length).str(type).bytes(b).out();
};
const full = (type, version, flags, build, ...children) => {
  const w = new W().u8(version).u24(flags); build?.(w);
  return box(type, w.out(), ...children);
};
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

function descriptor(tag, payload) {
  const w = new W().u8(tag);
  let n = payload.length; const lens = [];
  do { lens.unshift(n & 0x7f); n >>= 7; } while (n);
  lens.forEach((v, i) => w.u8(v | (i < lens.length - 1 ? 0x80 : 0)));
  return w.bytes(payload).out();
}

function stbl(t, sampleEntry, offsets) {
  const n = t.samples.length;
  // stts: decode-time deltas, run-length
  const runs = [];
  for (const s of t.samples) { const last = runs[runs.length - 1]; if (last && last[1] === s.dur) last[0]++; else runs.push([1, s.dur]); }
  const ctts = t.samples.some((s) => s.cto) ? full('ctts', 1, 0, (w) => { w.u32(n); for (const s of t.samples) w.u32(1).i32(s.cto); }) : null;
  const sync = t.kind === 'video' ? t.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean) : null;
  return box('stbl',
    full('stsd', 0, 0, (w) => w.u32(1), sampleEntry),
    full('stts', 0, 0, (w) => { w.u32(runs.length); for (const [c, d] of runs) w.u32(c).u32(d); }),
    ctts,
    sync && sync.length < n ? full('stss', 0, 0, (w) => { w.u32(sync.length); for (const i of sync) w.u32(i); }) : null,
    full('stsc', 0, 0, (w) => w.u32(1).u32(1).u32(1).u32(1)), // one sample per chunk
    full('stsz', 0, 0, (w) => { w.u32(0).u32(n); for (const s of t.samples) w.u32(s.data.length); }),
    full('stco', 0, 0, (w) => { w.u32(n); for (const o of offsets) w.u32(o); }),
  );
}

function trak(t, id, movieDur, offsets) {
  const isV = t.kind === 'video';
  const tkhd = full('tkhd', 0, 3, (w) => {
    w.u32(0).u32(0).u32(id).u32(0).u32(movieDur).zeros(8).u16(0).u16(0).u16(isV ? 0 : 0x0100).u16(0);
    for (const m of MATRIX) w.u32(m);
    w.u32(isV ? t.width << 16 : 0).u32(isV ? t.height << 16 : 0);
  });
  const mdhd = full('mdhd', 0, 0, (w) => w.u32(0).u32(0).u32(t.timescale).u32(t.duration).u16(0x55c4).u16(0));
  const hdlr = full('hdlr', 0, 0, (w) => w.u32(0).str(isV ? 'vide' : 'soun').zeros(12).str(isV ? 'VideoHandler\0' : 'SoundHandler\0'));
  const mhd = isV ? full('vmhd', 0, 1, (w) => w.zeros(8)) : full('smhd', 0, 0, (w) => w.u32(0));
  const dinf = box('dinf', full('dref', 0, 0, (w) => w.u32(1), full('url ', 0, 1)));
  let entry;
  if (isV) {
    const w = new W().zeros(6).u16(1).u16(0).u16(0).zeros(12).u16(t.width).u16(t.height).u32(0x00480000).u32(0x00480000).u32(0).u16(1).zeros(32).u16(0x0018).u16(0xffff);
    entry = box('avc1', w.out(), box('avcC', t.description), box('pasp', new W().u32(1).u32(1).out()));
  } else {
    const asc = t.description;
    const dcd = descriptor(0x04, new W().u8(0x40).u8(0x15).u24(0).u32(t.bitrate || 160000).u32(t.bitrate || 160000).bytes(descriptor(0x05, asc)).out());
    const esd = descriptor(0x03, new W().u16(0).u8(0).bytes(dcd).bytes(descriptor(0x06, Uint8Array.of(2))).out());
    const w = new W().zeros(6).u16(1).zeros(8).u16(t.channels).u16(16).u16(0).u16(0).u32(t.sampleRate << 16);
    entry = box('mp4a', w.out(), full('esds', 0, 0, (x) => x.bytes(esd)));
  }
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', mhd, dinf, stbl(t, entry, offsets))));
}

/** AAC-LC AudioSpecificConfig when the encoder gives none */
export function aacConfig(sampleRate, channels) {
  const idx = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350].indexOf(sampleRate);
  return Uint8Array.of((2 << 3) | (idx >> 1), ((idx & 1) << 7) | (channels << 3));
}

/**
 * video: { width, height, description (avcC), chunks: [{ data:Uint8Array, timestamp(µs), duration(µs), key }] }
 * audio: { sampleRate, channels, description (ASC), bitrate, chunks: [...] } or null
 * → Uint8Array of a complete .mp4
 */
export function muxMP4({ video, audio = null }) {
  const VTS = 90000;
  const tracks = [];
  // video: decode order as delivered; decode times = the sorted presentation times (handles B-frames with ctts)
  const vs = video.chunks;
  const pts = vs.map((c) => Math.round((c.timestamp * VTS) / 1e6));
  const sorted = [...pts].sort((a, b) => a - b);
  const vSamples = vs.map((c, i) => {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[i] + Math.round(((c.duration || 1e6 / 30) * VTS) / 1e6);
    return { data: c.data, key: c.key, dur: Math.max(1, next - sorted[i]), cto: pts[i] - sorted[i], t: sorted[i] / VTS };
  });
  const vDur = vSamples.reduce((a, s) => a + s.dur, 0);
  tracks.push({ kind: 'video', timescale: VTS, duration: vDur, samples: vSamples, width: video.width, height: video.height, description: new Uint8Array(video.description) });
  if (audio?.chunks?.length) {
    const ts = audio.sampleRate;
    const aSamples = audio.chunks.map((c) => ({ data: c.data, key: true, dur: Math.max(1, Math.round(((c.duration || (1024 * 1e6) / ts) * ts) / 1e6)), cto: 0, t: c.timestamp / 1e6 }));
    tracks.push({ kind: 'audio', timescale: ts, duration: aSamples.reduce((a, s) => a + s.dur, 0), samples: aSamples, sampleRate: ts, channels: audio.channels, bitrate: audio.bitrate, description: new Uint8Array(audio.description || aacConfig(ts, audio.channels)) });
  }
  // interleave samples by time so players can stream it
  const order = [];
  tracks.forEach((t, ti) => t.samples.forEach((s, si) => order.push({ ti, si, t: s.t })));
  order.sort((a, b) => a.t - b.t || a.ti - b.ti);
  const movieDur = Math.round(Math.max(...tracks.map((t) => (t.duration / t.timescale) * 1000)));
  const ftyp = box('ftyp', new W().str('isom').u32(512).str('isom').str('iso2').str('avc1').str('mp41').out());
  const build = (offs) => box('moov',
    full('mvhd', 0, 0, (w) => { w.u32(0).u32(0).u32(1000).u32(movieDur).u32(0x00010000).u16(0x0100).zeros(10); for (const m of MATRIX) w.u32(m); w.zeros(24).u32(tracks.length + 1); }),
    ...tracks.map((t, ti) => trak(t, ti + 1, movieDur, offs[ti])));
  const zero = tracks.map((t) => t.samples.map(() => 0));
  const moovLen = build(zero).length;
  const dataLen = order.reduce((a, o) => a + tracks[o.ti].samples[o.si].data.length, 0);
  const big = dataLen + 8 > 0xffffffff;
  if (big) throw new Error('الفيديو أكبر من 4GB');
  let pos = ftyp.length + moovLen + 8;
  const offs = tracks.map((t) => new Array(t.samples.length));
  for (const o of order) { offs[o.ti][o.si] = pos; pos += tracks[o.ti].samples[o.si].data.length; }
  const moov = build(offs);
  const out = new Uint8Array(ftyp.length + moov.length + 8 + dataLen);
  let p = 0;
  out.set(ftyp, p); p += ftyp.length;
  out.set(moov, p); p += moov.length;
  out.set(new W().u32(8 + dataLen).str('mdat').out(), p); p += 8;
  for (const o of order) { const d = tracks[o.ti].samples[o.si].data; out.set(d, p); p += d.length; }
  return out;
}
