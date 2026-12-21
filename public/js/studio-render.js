// Content Studio — media helpers that run in the browser (no paid editor, nothing leaves the system):
//  • chunked upload of big phone videos
//  • footage sampling for Sara: per-second quality metrics (sharpness, light, shake) + small frames for the AI
//  • the renderer: plays the edit plan into a canvas (cuts, slow-mo, zoom, fades, colour, synced Arabic captions,
//    plate & face blur, gold brand frame, logo, outro), mixes original sound (cleaned) with licensed music,
//    and writes an exact, fast-start MP4 frame by frame (WebCodecs; MediaRecorder fallback); plus the cover image.
import { currentBranch } from './lib.js';

const headers = (extra = {}) => { const b = currentBranch(); return { ...(b ? { 'X-Branch': b } : {}), ...extra }; };
async function jfetch(url, opts = {}) {
  const r = await fetch(url, { credentials: 'same-origin', ...opts, headers: headers(opts.headers) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status, details: j.details });
  return j;
}

/** duration / size of a local file */
export function probe(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    if (file.type.startsWith('image/')) { const im = new Image(); im.onload = () => done({ width: im.naturalWidth, height: im.naturalHeight }); im.onerror = () => done({}); im.src = url; return; }
    const el = document.createElement(file.type.startsWith('audio/') ? 'audio' : 'video');
    el.preload = 'metadata'; el.muted = true;
    el.onloadedmetadata = () => done({ duration: Number.isFinite(el.duration) ? el.duration : null, width: el.videoWidth || null, height: el.videoHeight || null });
    el.onerror = () => done({});
    setTimeout(() => done({}), 8000);
    el.src = url;
  });
}

const MIME_FIX = { mov: 'video/quicktime', mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', '3gp': 'video/3gpp' };
/** upload in 12 MB pieces with retry; meta: { kind, post_id, dept, shot_ref, notes, licence, version } */
export async function uploadFile(file, meta, onProgress = () => {}) {
  const mime = file.type || MIME_FIX[(file.name.split('.').pop() || '').toLowerCase()] || '';
  const info = await probe(file).catch(() => ({}));
  const init = await jfetch('/api/content/upload/init', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...meta, name: file.name, size: file.size, mime }) });
  let off = 0, tries = 0;
  // survives a weak or dropped connection: waits and continues from what the server already has (≈ 3 minutes of patience)
  while (off < file.size) {
    const part = file.slice(off, off + init.chunk);
    try {
      const r = await jfetch(`/api/content/upload/${init.upload_id}/chunk?offset=${off}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: part });
      off = r.received; tries = 0;
      onProgress(off / file.size);
    } catch (e) {
      if (e.status === 404 || e.status === 403 || ++tries > 12) throw e;
      if (e.details?.expected !== undefined) { off = e.details.expected; continue; }
      onProgress(off / file.size, 'retry');
      await new Promise((r) => setTimeout(r, Math.min(30000, 2000 * tries)));
      const st = await jfetch(`/api/content/upload/${init.upload_id}`).catch(() => null);
      if (st) off = st.received;
    }
  }
  return jfetch(`/api/content/upload/${init.upload_id}/done`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(info) });
}

// ---------------- footage sampling ----------------
const cnv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
/** wait until the codec takes work off its queue (event-driven: still prompt when the page is in the background) */
const nextDequeue = (codec) => new Promise((r) => { const t = setTimeout(r, 50); codec.addEventListener('dequeue', () => { clearTimeout(t); r(); }, { once: true }); });
const seek = (v, t) => new Promise((res) => { const on = () => { v.removeEventListener('seeked', on); res(); }; v.addEventListener('seeked', on); v.currentTime = Math.max(0, t); setTimeout(res, 3000); });
function loadVideo(url, { muted = true } = {}) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.crossOrigin = 'use-credentials'; v.preload = 'auto'; v.playsInline = true; v.muted = muted;
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error('تعذر فتح الفيديو'));
    v.src = url;
  });
}
const loadImage = (url) => new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'use-credentials'; im.onload = () => res(im); im.onerror = () => rej(new Error('تعذر فتح الصورة')); im.src = url; });

function stats(ctx, w, h, prev) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0, j = 0; i < d.length; i += 4, j++) { g[j] = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255; sum += g[j]; }
  let lap = 0, n = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) { const k = y * w + x; const v = 4 * g[k] - g[k - 1] - g[k + 1] - g[k - w] - g[k + w]; lap += v * v; n++; }
  let motion = 0;
  if (prev) { for (let k = 0; k < g.length; k += 3) motion += Math.abs(g[k] - prev[k]); motion = motion / (g.length / 3); }
  return { g, bright: sum / g.length, sharp: Math.min(1, Math.sqrt(lap / Math.max(1, n)) * 6), motion: Math.min(1, motion * 4) };
}

/** assets: [{id, media, url, duration}] → { metrics: {id: [{t,sharp,bright,motion}]}, frames: [{asset_id,t,data}], durations } */
export async function sampleFootage(assets, onProgress = () => {}) {
  const metrics = {}, frames = [], durations = {};
  const vids = assets.filter((a) => a.media === 'video');
  const imgs = assets.filter((a) => a.media === 'image');
  const perAsset = Math.max(3, Math.floor(36 / Math.max(1, vids.length + imgs.length)));
  const small = cnv(96, 170), sx = small.getContext('2d', { willReadFrequently: true });
  let done = 0;
  for (const a of vids) {
    const v = await loadVideo(a.url);
    const dur = Math.min(v.duration || a.duration || 0, 180);
    durations[a.id] = v.duration;
    const m = [];
    let prev = null;
    const frameEvery = Math.max(1, Math.floor(dur / perAsset));
    for (let t = 0; t < dur; t += 1) {
      await seek(v, t + 0.2);
      sx.drawImage(v, 0, 0, small.width, small.height);
      const s = stats(sx, small.width, small.height, prev);
      prev = s.g;
      // shake = change within 0.15 s (a moving car or a slow pan changes little; a shaking hand changes a lot)
      let shake = 0;
      if (t + 0.35 < dur) { await seek(v, t + 0.35); sx.drawImage(v, 0, 0, small.width, small.height); shake = stats(sx, small.width, small.height, s.g).motion; }
      m.push({ t, sharp: +s.sharp.toFixed(3), bright: +s.bright.toFixed(3), motion: +s.motion.toFixed(3), shake: +shake.toFixed(3) });
      if (t % frameEvery === 0 && frames.filter((f) => f.asset_id === a.id).length < perAsset) {
        const sc = 384 / Math.max(v.videoWidth, v.videoHeight), c = cnv(Math.round(v.videoWidth * sc), Math.round(v.videoHeight * sc));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        frames.push({ asset_id: a.id, t, data: c.toDataURL('image/jpeg', 0.7).split(',')[1] });
      }
      onProgress((done + t / Math.max(1, dur)) / (vids.length + imgs.length));
    }
    metrics[a.id] = m;
    v.removeAttribute('src'); v.load();
    done++;
  }
  for (const a of imgs) {
    const im = await loadImage(a.url);
    const sc = 384 / Math.max(im.naturalWidth, im.naturalHeight), c = cnv(Math.round(im.naturalWidth * sc), Math.round(im.naturalHeight * sc));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    frames.push({ asset_id: a.id, t: 0, data: c.toDataURL('image/jpeg', 0.7).split(',')[1] });
    done++; onProgress(done / (vids.length + imgs.length));
  }
  return { metrics, frames: frames.slice(0, 40), durations };
}

// ---------------- renderer ----------------
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/), lines = [];
  let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

function coverRect(sw, sh, W, H, zoom = 1) {
  const s = Math.max(W / sw, H / sh) * zoom;
  const w = sw * s, h = sh * s;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h, s };
}

/** nearest AI box sample for asset at source time t (boxes normalised 0–1000 as [ymin,xmin,ymax,xmax]) */
function boxesAt(plan, assetId, t) {
  const list = plan.blur?.boxes?.[assetId] || [];
  let best = null, bd = 1.6;
  for (const b of list) { const d = Math.abs(b.t - t); if (d < bd) { bd = d; best = b; } }
  const out = [];
  if (best) {
    if (plan.blur.plates !== false) for (const b of best.plates || []) out.push({ y0: b[0] / 1000, x0: b[1] / 1000, y1: b[2] / 1000, x1: b[3] / 1000, pad: 0.35 });
    // AI face boxes can be off by about a head's width: the blur covers ~3× the box (over-blur beats a visible face)
    if (plan.blur.faces !== false) for (const b of best.faces || []) out.push({ y0: b[0] / 1000, x0: b[1] / 1000, y1: b[2] / 1000, x1: b[3] / 1000, pad: 1.0 });
  }
  for (const m of plan.blur?.manual || []) if (m.asset_id === assetId) out.push({ x0: m.x, y0: m.y, x1: m.x + m.w, y1: m.y + m.h, pad: 0 });
  return out;
}

/** plates in what the vertical video will actually show: the visible part of the frame, with the export's colour
 *  filter, cut into 3 overlapping squares (top / middle / bottom) so each plate is ~2× larger for the detector.
 *  (One shrunken frame found a real plate in 5 of 85 frames; the squares found it in 74 of 85.) → boxes 0–1 in source coords */
const scanCnv = cnv(640, 640), scanCtx = scanCnv.getContext('2d', { willReadFrequently: true });
async function scanVisible(v, W, H, detect, filter = 'none') {
  const vw = v.videoWidth || v.naturalWidth, vh = v.videoHeight || v.naturalHeight; // video or photo
  if (!vw || !vh) return [];
  const r = coverRect(vw, vh, W, H, 1);
  const sx = Math.max(0, -r.x / r.s), sy = Math.max(0, -r.y / r.s), sw = Math.min(vw - sx, W / r.s), sh = Math.min(vh - sy, H / r.s);
  const side = Math.min(sw, sh), long = Math.max(sw, sh), portrait = sh >= sw;
  const offs = long - side < 1 ? [0] : [0, (long - side) / 2, long - side];
  const out = [];
  await Promise.all(offs.map((o) => {
    const tx = sx + (portrait ? 0 : o), ty = sy + (portrait ? o : 0);
    scanCtx.filter = filter; scanCtx.drawImage(v, tx, ty, side, side, 0, 0, 640, 640); scanCtx.filter = 'none';
    return detect(scanCnv).then((bs) => { for (const q of bs) if (q.score > 0.2) out.push({ x0: (tx + (q.x0 / 640) * side) / vw, y0: (ty + (q.y0 / 640) * side) / vh, x1: (tx + (q.x1 / 640) * side) / vw, y1: (ty + (q.y1 / 640) * side) / vh, pad: 0.35 }); });
  }));
  // the squares overlap: merge duplicates
  const merged = [];
  for (const b of out) { const m = merged.find((x) => !(b.x1 < x.x0 || b.x0 > x.x1 || b.y1 < x.y0 || b.y0 > x.y1)); if (m) Object.assign(m, { x0: Math.min(m.x0, b.x0), y0: Math.min(m.y0, b.y0), x1: Math.max(m.x1, b.x1), y1: Math.max(m.y1, b.y1) }); else merged.push({ ...b }); }
  return merged;
}

let plateDetector = null;
async function loadPlateDetector() {
  if (plateDetector !== null) return plateDetector;
  try { plateDetector = await workerPool(true).catch(() => workerPool(false)); } catch (e) {
    console.warn('plate workers unavailable — using the page thread', e);
    try { const m = await import('./anpr-global.js'); plateDetector = (await m.loadGlobal()) ? m.detectPlates : false; } catch { plateDetector = false; }
  }
  return plateDetector;
}
/** several detectors side by side → detect(canvas ≤ 640 px) ; the pixels are read at once, so the canvas can be reused */
async function workerPool(gpu) {
  const n = gpu ? 1 : Math.max(1, Math.min(5, (navigator.hardwareConcurrency || 4) - 2));
  let seq = 0; const waiting = new Map(), pool = [];
  const send = (w, msg, tr) => new Promise((res, rej) => { const id = ++seq; const tm = setTimeout(() => { waiting.delete(id); rej(new Error('كاشف اللوحات لم يستجب')); }, 90000); waiting.set(id, { res: (x) => { clearTimeout(tm); res(x); }, rej: (e) => { clearTimeout(tm); rej(e); } }); w.load++; w.postMessage({ ...msg, id }, tr || []); }).finally(() => { w.load--; });
  for (let i = 0; i < n; i++) {
    const w = new Worker('/js/plate-worker.js', { type: 'module' }); w.load = 0;
    w.onmessage = ({ data: m }) => { const p = waiting.get(m.id); waiting.delete(m.id); if (p) m.ok ? p.res(m.boxes) : p.rej(new Error(m.error)); };
    w.onerror = (e) => { for (const p of waiting.values()) p.rej(new Error(e.message || 'worker')); waiting.clear(); };
    pool.push(w);
  }
  try { await Promise.all(pool.map((w) => send(w, { init: true, gpu }))); } catch (e) { pool.forEach((w) => w.terminate()); throw e; }
  const run = (c) => {
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    return send(pool.reduce((a, b) => (b.load < a.load ? b : a)), { rgba: d.buffer, w: c.width, h: c.height }, [d.buffer]);
  };
  run.size = n; run.gpu = !!gpu;
  return run;
}

// ---------------- exact renderer (WebCodecs) ----------------
// Frame by frame with exact timestamps: a slow computer only makes the export take longer — the file itself never
// gets gaps, frozen frames or drift. Video: H.264 1080×1920 30fps; audio mixed offline (original sound cleaned,
// licensed music ducked) and encoded to AAC; written as a fast-start MP4 (moov first — what Instagram asks for).
const exactSupport = (async () => {
  try {
    if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined' || typeof VideoFrame === 'undefined' || !('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return null;
    let codec = null;
    for (const c of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']) {
      const s = await VideoEncoder.isConfigSupported({ codec: c, width: 1080, height: 1920, bitrate: 8e6, framerate: 30, avc: { format: 'avc' } }).catch(() => null);
      if (s?.supported) { codec = c; break; }
    }
    const a = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }).catch(() => null);
    return codec && a?.supported ? { codec } : null;
  } catch { return null; }
})();

const audioCache = new Map();
async function decodeAudioOf(url, actx) {
  if (audioCache.has(url)) return audioCache.get(url);
  const p = (async () => {
    try {
      const r = await fetch(url, { credentials: 'same-origin' });
      const len = Number(r.headers.get('content-length') || 0);
      if (len > 900e6) return null; // a huge file: keep memory safe (picture still renders, original sound muted)
      return await actx.decodeAudioData(await r.arrayBuffer());
    } catch { return null; } // no audio track
  })();
  audioCache.set(url, p);
  return p;
}

async function renderExact(plan, assets, { brand = {}, logoUrl = null, musicUrl = null, preview = null, onProgress = () => {}, quality = 'hd' } = {}, sup) {
  const { muxMP4 } = await import('./mp4-mux.js');
  const fps = 30;
  const [W0, H0] = plan.size || [1080, 1920];
  const k = quality === 'fast' ? 0.5 : 1;
  const W = Math.round(W0 * k / 2) * 2, H = Math.round(H0 * k / 2) * 2;
  const canvas = cnv(W, H), ctx = canvas.getContext('2d', { willReadFrequently: false });
  const tmp = cnv(W, H), tctx = tmp.getContext('2d');
  const colors = plan.brand?.colors || brand.colors || { gold: '#C9A227', text: '#fff', bg: '#0B0B0D' };
  const font = (px, w = 800) => `${w} ${Math.round(px * k)}px ${plan.caption_style?.font || 'Cairo'}, "Segoe UI", Tahoma, sans-serif`;
  const filter = `brightness(${plan.color?.brightness || 1}) contrast(${plan.color?.contrast || 1}) saturate(${plan.color?.saturate || 1})${plan.color?.warmth > 0 ? ` sepia(${Math.min(0.5, plan.color.warmth)})` : ''}`;
  const logo = plan.brand?.logo && logoUrl ? await loadImage(logoUrl).catch(() => null) : null;
  const detect = plan.blur?.plates !== false ? await loadPlateDetector() : false;
  const readable = detect ? (await import('./anpr-global.js')).readableText : null;
  try { await document.fonts?.load?.(font(64, 900)); } catch {}
  const clips = (plan.clips || []).filter((c) => assets[c.asset_id]);
  if (!clips.length) throw new Error('لا توجد لقطات للتصدير');
  const durOf = (c) => (c.out - c.in) / (c.speed || 1);
  const starts = []; { let t = 0; for (const c of clips) { starts.push(t); t += durOf(c); } }
  const clipsEnd = clips.reduce((a, c) => a + durOf(c), 0);
  const outroDur = plan.brand?.outro ? 2 : 0;
  const total = clipsEnd + outroDur;
  const totalFrames = Math.max(1, Math.round(total * fps));
  const mirror = () => { if (preview) preview.getContext('2d').drawImage(canvas, 0, 0, preview.width, preview.height); };

  // ---- plates: scanned before the export (adaptive, 2–8 scans a second), interpolated per frame ----
  const det = cnv(640, 360), dctx = det.getContext('2d', { willReadFrequently: true });
  const track = {};
  if (detect) {
    for (const c of clips) if (assets[c.asset_id].media === 'image' && !track[c.asset_id]) track[c.asset_id] = [{ t: 0, boxes: await scanVisible(await loadImage(assets[c.asset_id].url), W, H, detect, filter) }];
    const todo = clips.filter((c) => assets[c.asset_id].media === 'video');
    const span = todo.reduce((a, c) => a + (c.out - c.in), 0) || 1;
    let doneS = 0;
    for (const c of todo) {
      const v = await loadVideo(assets[c.asset_id].url + (assets[c.asset_id].url.includes('?') ? '&' : '?') + 'scan=1', { muted: true });
      const list = (track[c.asset_id] = track[c.asset_id] || []);
      const at = async (t) => {
        t = Math.max(0, Math.min(t, (v.duration || t + 1) - 0.05));
        const hit = list.find((x) => Math.abs(x.t - t) < 0.04);
        if (hit) return hit;
        await seek(v, t);
        const e = { t, boxes: await scanVisible(v, W, H, detect, filter) };
        list.push(e); return e;
      };
      const same = (p, q) => p.boxes.length === q.boxes.length && p.boxes.every((x) => q.boxes.some((y) => Math.abs(x.x0 - y.x0) + Math.abs(x.y0 - y.y0) + Math.abs(x.x1 - y.x1) + Math.abs(x.y1 - y.y1) < 0.06));
      const refine = async (p, q) => { if (q.t - p.t <= 0.13 || same(p, q)) return; const m = await at((p.t + q.t) / 2); await refine(p, m); await refine(m, q); };
      let prev = await at(c.in - 0.1);
      for (let t = c.in + 0.23; ; t += 0.33) {
        const cur = await at(Math.min(t, c.out + 0.1));
        await refine(prev, cur);
        prev = cur;
        doneS = Math.min(span, doneS + 0.33); onProgress(0.15 * (doneS / span), `سارة تتتبع اللوحات… ${Math.round((doneS / span) * 100)}%`);
        if (t >= c.out + 0.1) break;
      }
      list.sort((x, y) => x.t - y.t);
      const own = list.map((e) => e.boxes);
      list.forEach((e, j) => { for (const nb of [own[j - 1], own[j + 1]]) for (const b of nb || []) if (!e.boxes.some((x) => !(b.x1 < x.x0 || b.x0 > x.x1 || b.y1 < x.y0 || b.y0 > x.y1))) e.boxes = [...e.boxes, b]; });
      v.removeAttribute('src'); v.load();
    }
  }
  const pinned = {};
  const pinnedAt = (id, t) => (pinned[id] || []).filter((l) => Math.abs(l.t - t) <= 0.25).map((l) => l.box);
  const tracked = (id, t) => {
    const list = track[id];
    if (!list?.length) return [];
    let i = list.findIndex((x) => x.t > t); if (i === -1) i = list.length;
    const a = list[i - 1], b = list[i];
    if (!a || !b) return (a || b).boxes;
    const f = (t - a.t) / Math.max(0.01, b.t - a.t);
    const cx = (q) => [(q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2];
    const out = [], usedB = new Set();
    for (const p of a.boxes) {
      const [px, py] = cx(p); let best = -1, bd = 0.12;
      b.boxes.forEach((q, j) => { if (usedB.has(j)) return; const [qx, qy] = cx(q); const d = Math.hypot(px - qx, py - qy); if (d < bd) { bd = d; best = j; } });
      if (best >= 0) { usedB.add(best); const q = b.boxes[best]; out.push({ x0: p.x0 + (q.x0 - p.x0) * f, y0: p.y0 + (q.y0 - p.y0) * f, x1: p.x1 + (q.x1 - p.x1) * f, y1: p.y1 + (q.y1 - p.y1) * f, pad: 0.3 }); }
      else out.push(p);
    }
    b.boxes.forEach((q, j) => { if (!usedB.has(j)) out.push(q); });
    return out;
  };

  // ---- drawing (shared by every frame) ----
  const bc = cnv(8, 8), bctx = bc.getContext('2d');
  let frameRects = [];
  const blurRegions = (r, regions, sw, sh) => {
    frameRects = [];
    for (const b of regions) {
      const pw = (b.x1 - b.x0) * b.pad, ph = (b.y1 - b.y0) * b.pad;
      let x = r.x + (b.x0 - pw) * sw * r.s, y = r.y + (b.y0 - ph) * sh * r.s, w = (b.x1 - b.x0 + 2 * pw) * sw * r.s, h = (b.y1 - b.y0 + 2 * ph) * sh * r.s;
      const x0 = Math.max(0, x), y0 = Math.max(0, y); w = Math.min(W, x + w) - x0; h = Math.min(H, y + h) - y0; x = x0; y = y0;
      if (w < 2 || h < 2) continue;
      frameRects.push([x, y, x + w, y + h]);
      const m = Math.max(6, Math.min(w, h) * 0.25);
      const sx = Math.max(0, x - m), sy = Math.max(0, y - m), sW = Math.min(W, x + w + m) - sx, sH = Math.min(H, y + h + m) - sy;
      const cell = Math.max(10, Math.min(w, h) / 5); // ≥ 1/5 of the plate per cell: characters end up under one pixel
      const tw = Math.max(2, Math.round(sW / cell)), th = Math.max(2, Math.round(sH / cell));
      if (bc.width !== tw || bc.height !== th) { bc.width = tw; bc.height = th; }
      bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'medium';
      bctx.clearRect(0, 0, tw, th); bctx.drawImage(canvas, sx, sy, sW, sH, 0, 0, tw, th);
      ctx.save(); ctx.beginPath(); roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.2); ctx.clip();
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bc, 0, 0, tw, th, sx, sy, sW, sH);
      ctx.restore();
    }
  };
  const still = cnv(2, 2), stillCtx = still.getContext('2d'); let stillT = 0; // the frozen source frame and its exact time
  const freeze = (v, t) => { if (still.width !== v.videoWidth || still.height !== v.videoHeight) { still.width = v.videoWidth; still.height = v.videoHeight; } stillCtx.drawImage(v, 0, 0); stillT = t; };
  let drawn = null; // what the current frame shows: { assetId, srcT, r, sw, sh }
  const drawOverlay = (t) => {
    if (plan.brand?.frame) { ctx.save(); ctx.strokeStyle = colors.gold; ctx.lineWidth = 6 * k; ctx.globalAlpha = 0.9; ctx.strokeRect(22 * k, 22 * k, W - 44 * k, H - 44 * k); ctx.restore(); }
    if (logo) { const lw = 150 * k, lh = lw * (logo.naturalHeight / logo.naturalWidth); ctx.globalAlpha = 0.92; ctx.drawImage(logo, W - lw - 46 * k, 46 * k, lw, lh); ctx.globalAlpha = 1; }
    else if (plan.brand?.logo) { ctx.save(); ctx.font = font(34, 900); ctx.fillStyle = colors.gold; ctx.textAlign = 'right'; ctx.direction = 'rtl'; ctx.fillText(brand.name || 'الراشد', W - 50 * k, 90 * k); ctx.restore(); }
    const cap = (plan.captions || []).find((c) => t >= c.t0 && t < c.t1);
    if (cap?.text) {
      const hook = cap.style === 'hook';
      const size = (plan.caption_style?.size || 64) * (hook ? 1.18 : 1);
      ctx.save(); ctx.font = font(size, 900); ctx.direction = 'rtl'; ctx.textAlign = 'center';
      const lines = wrap(ctx, cap.text, W * 0.82);
      const lh = size * k * 1.28, bh = lines.length * lh + 36 * k, y0 = hook ? H * 0.16 : H * 0.70;
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 64 * k;
      // captions ease in over 0.2 s
      ctx.globalAlpha = Math.min(1, (t - cap.t0) / 0.2 + 0.15);
      ctx.fillStyle = plan.caption_style?.box || 'rgba(0,0,0,.55)'; roundRect(ctx, (W - bw) / 2, y0 - 18 * k, bw, bh, 22 * k); ctx.fill();
      if (hook) { ctx.fillStyle = colors.gold; ctx.fillRect((W - bw) / 2 + 24 * k, y0 + bh - 26 * k, bw - 48 * k, 5 * k); }
      ctx.fillStyle = hook ? colors.gold2 || colors.gold : plan.caption_style?.color || '#fff';
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8 * k;
      lines.forEach((l, i) => ctx.fillText(l, W / 2, y0 + lh * (i + 0.78)));
      ctx.restore();
    }
  };
  const drawSource = (src, sw, sh, el, dur, assetId, srcT, zoomMax) => {
    const z = plan.zoom ? 1 + zoomMax * Math.min(1, el / Math.max(0.5, dur)) : 1;
    const r = coverRect(sw, sh, W, H, z);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.filter = filter; ctx.drawImage(src, r.x, r.y, r.w, r.h); ctx.filter = 'none';
    blurRegions(r, [...boxesAt(plan, assetId, srcT), ...tracked(assetId, srcT), ...pinnedAt(assetId, srcT)], sw, sh);
    drawn = { assetId, srcT, r, sw, sh, rects: frameRects };
  };
  const drawOutro = (el) => {
    ctx.fillStyle = colors.bg || '#0B0B0D'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, W * 0.8); g.addColorStop(0, 'rgba(201,162,39,.28)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = Math.min(1, el / 0.4);
    if (logo) { const lw = W * 0.38, lh = lw * (logo.naturalHeight / logo.naturalWidth); ctx.drawImage(logo, (W - lw) / 2, H * 0.40 - lh / 2, lw, lh); }
    else { ctx.font = font(120, 900); ctx.fillStyle = colors.gold; ctx.textAlign = 'center'; ctx.direction = 'rtl'; ctx.fillText(brand.name || 'الراشد', W / 2, H * 0.43); }
    ctx.font = font(46, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.direction = 'rtl';
    wrap(ctx, plan.brand.outro_text || brand.outro_text || '', W * 0.84).forEach((l, i) => ctx.fillText(l, W / 2, H * 0.58 + i * 62 * k));
    ctx.globalAlpha = 1;
    if (plan.brand?.frame) { ctx.strokeStyle = colors.gold; ctx.lineWidth = 6 * k; ctx.strokeRect(22 * k, 22 * k, W - 44 * k, H - 44 * k); }
  };

  // ---- video encoder + picture pass (repeatable) ----
  let vChunks = [], vDesc = null, vErr = null, venc = null, frameNo = 0, frameInfo = [], pass = 0;
  const picturePass = async () => {
  vChunks = []; vDesc = null; vErr = null; frameNo = 0; frameInfo = []; pass++;
  venc = new VideoEncoder({
    output: (c, m) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); vChunks.push({ data: d, timestamp: c.timestamp, duration: c.duration, key: c.type === 'key' }); if (m?.decoderConfig?.description) vDesc = m.decoderConfig.description; },
    error: (e) => { vErr = e; },
  });
  venc.configure({ codec: sup.codec, width: W, height: H, bitrate: quality === 'fast' ? 3e6 : 10e6, framerate: fps, avc: { format: 'avc' } });
  const emit = async () => {
    if (vErr) throw vErr;
    frameInfo[frameNo] = drawn; drawn = null;
    const vf = new VideoFrame(canvas, { timestamp: Math.round((frameNo * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: frameNo % (fps * 2) === 0 });
    vf.close();
    frameNo++;
    if (frameNo % 3 === 0) mirror();
    onProgress(0.15 + 0.6 * (frameNo / totalFrames), (pass > 1 ? 'إعادة تصدير بعد تمويه لوحة إضافية — ' : '') + (frameNo / fps < clipsEnd ? `مونتاج ${Math.round((frameNo / totalFrames) * 100)}%` : 'الخاتمة'));
    for (const t0 = performance.now(); venc.encodeQueueSize > 4; ) {
      if (vErr) throw vErr;
      if (performance.now() - t0 > 30000) throw new Error('المُرمِّز توقف عن الاستجابة');
      await nextDequeue(venc);
    }
  };

  // ---- picture, frame by frame ----
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i], a = assets[c.asset_id], speed = c.speed || 1, dur = durOf(c);
    const f0 = Math.round(starts[i] * fps), f1 = Math.round((starts[i] + dur) * fps);
    const fadeMs = i > 0 && plan.transition === 'fade' ? plan.transition_ms || 350 : 0;
    if (fadeMs) tctx.drawImage(canvas, 0, 0);
    const finish = (el) => {
      if (fadeMs && el * 1000 < fadeMs) { ctx.globalAlpha = 1 - (el * 1000) / fadeMs; ctx.drawImage(tmp, 0, 0); ctx.globalAlpha = 1; }
      drawOverlay(starts[i] + el);
    };
    if (a.media === 'image') {
      const im = await loadImage(a.url);
      for (let f = f0; f < f1; f++) { const el = f / fps - starts[i]; drawSource(im, im.naturalWidth, im.naturalHeight, el, dur, c.asset_id, 0, 0.08); finish(el); await emit(); }
      continue;
    }
    // video: played at half speed (the decoder always keeps up); every presented frame feeds the output frames
    // whose source time it covers — dropped decoder frames are repeated, never shift the timeline
    const v = await loadVideo(a.url + (a.url.includes('?') ? '&' : '?') + 'clip=' + i, { muted: true });
    await seek(v, c.in);
    const srcAt = (f) => c.in + (f / fps - starts[i]) * speed;
    let f = f0;
    const drawUpTo = async (mediaT, force = false) => {
      while (f < f1 && (force || srcAt(f) <= mediaT + 0.5 / fps * speed)) {
        const el = f / fps - starts[i];
        drawSource(still, still.width, still.height, el, dur, c.asset_id, stillT, 0.05);
        finish(el);
        await emit();
        f++;
        if (!force && srcAt(f) > mediaT + 0.5 / fps * speed) break;
      }
    };
    freeze(v, v.currentTime);
    await drawUpTo(v.currentTime); // the first frame, exactly at the cut
    v.playbackRate = Math.max(0.25, Math.min(2, speed * 0.5));
    let ended = false, lastT = -1, stuckSince = performance.now();
    const onEnd = () => { ended = true; };
    v.addEventListener('ended', onEnd);
    await v.play().catch(() => {});
    while (f < f1 && !ended && !document.hidden) {
      const mediaT = await new Promise((res) => {
        let done = false;
        const fin = (x) => { if (!done) { done = true; clearTimeout(t); document.removeEventListener('visibilitychange', vis); res(x); } };
        const vis = () => fin(v.currentTime);
        const t = setTimeout(() => fin(v.currentTime), 700);
        document.addEventListener('visibilitychange', vis);
        v.requestVideoFrameCallback((now, md) => { if (!done) { freeze(v, md.mediaTime); fin(md.mediaTime); } });
      });
      if (mediaT > lastT + 1e-4) { lastT = mediaT; stuckSince = performance.now(); }
      else if (performance.now() - stuckSince > 3000) break; // the player stalled: finish this clip by seeking frame by frame
      if (venc.encodeQueueSize > 4 || mediaT >= c.out) v.pause();
      await drawUpTo(mediaT);
      if (mediaT >= c.out - 0.5 / fps) break;
      if (v.paused && !ended) await v.play().catch(() => {});
    }
    v.pause();
    // safety net (stalled player / end of file before the out point): every remaining frame is fetched by seeking
    while (f < f1 && !ended && srcAt(f) < (v.duration || Infinity) - 0.02) {
      await seek(v, srcAt(f)); freeze(v, srcAt(f));
      const el = f / fps - starts[i];
      drawSource(still, still.width, still.height, el, dur, c.asset_id, stillT, 0.05);
      finish(el);
      await emit();
      f++;
    }
    await drawUpTo(Infinity, true); // the clip's last frames (end of file / last frame held)
    v.removeEventListener('ended', onEnd);
    v.removeAttribute('src'); v.load();
  }
  for (let f = Math.round(clipsEnd * fps); f < totalFrames; f++) { drawOutro(f / fps - clipsEnd); await emit(); }
  await venc.flush(); venc.close();
  if (vErr) throw vErr;
  };

  // ---- privacy check of the ENCODED video (exactly what gets published): decode it, look for plates in the whole
  // picture of every 3rd frame (the vertical crop already makes plates large); a plate outside the blurred areas is added to the tracking and the picture is redone ----
  const checkOutput = async () => {
    if (!detect) return 0;
    const leaks = [];
    const frames = [];
    let decErr = null;
    const dec = new VideoDecoder({ output: (fr) => frames.push(fr), error: (e) => { decErr = e; } });
    dec.configure({ codec: sup.codec, codedWidth: W, codedHeight: H, description: vDesc });
    let idx = 0, checked = 0;
    const toCheck = [];
    for (let i = 0; i < frameInfo.length; i++) if (frameInfo[i] && i % 3 === 0) toCheck.push(i);
    const want = new Set(toCheck);
    const pending = []; // a failed check rejects: an unchecked video is never handed over as checked
    const consume = async () => {
      while (frames.length) {
        const fr = frames.shift(); const i = Math.round((fr.timestamp * fps) / 1e6);
        if (want.has(i)) {
          const info = frameInfo[i];
          const sc = 640 / Math.max(W, H), dw = Math.round(W * sc), dh = Math.round(H * sc);
          const sq = cnv(dw, dh); sq.getContext('2d', { willReadFrequently: true }).drawImage(fr, 0, 0, dw, dh);
          const job = (async () => {
            const bs = await detect(sq);
            for (const q of bs) {
              if (q.score < 0.25) continue;
              const rd = await readable(sq, q).catch(() => ({ readable: false }));
              // detector boxes are in sq pixels → output pixels
              q.x0 /= sc; q.x1 /= sc; q.y0 /= sc; q.y1 /= sc;
              const cx = (q.x0 + q.x1) / 2, cy = (q.y0 + q.y1) / 2;
              const covered = info.rects.some(([a, b, c2, d]) => cx >= a && cx <= c2 && cy >= b && cy <= d);
              if (window.__rlog) window.__rlog.push({ pass, frame: i, score: +q.score.toFixed(2), covered, text: rd.text, p: +(rd.p || 0).toFixed(2), readable: rd.readable });
              // unreadable, unsure detections (tyre treads, grilles: score < 0.75) are not plates worth a redo
              if (covered ? !rd.readable : !(rd.readable || q.score >= 0.75)) continue;
              const { r, sw, sh } = info;
              const toSrc = (px, py) => [(px - r.x) / r.s / sw, (py - r.y) / r.s / sh];
              const [x0, y0] = toSrc(q.x0, q.y0), [x1, y1] = toSrc(q.x1, q.y1);
              leaks.push({ assetId: info.assetId, t: info.srcT, box: { x0, y0, x1, y1, pad: covered ? 0.8 : 0.4 } });
            }
          checked++;
          onProgress(0.75 + 0.15 * (checked / Math.max(1, toCheck.length)), `سارة تتأكد إنه ما في لوحة ظاهرة… ${Math.round((checked / Math.max(1, toCheck.length)) * 100)}%`);
          })();
          pending.push(job); job.catch(() => {});
          if (pending.length >= (detect.size || 1) * 2) await pending.shift();
        }
        fr.close();
      }
    };
    for (const ch of vChunks) {
      dec.decode(new EncodedVideoChunk({ type: ch.key ? 'key' : 'delta', timestamp: ch.timestamp, duration: ch.duration, data: ch.data }));
      while (dec.decodeQueueSize > 3) await nextDequeue(dec);
      await consume();
      idx++;
    }
    await dec.flush(); await consume(); dec.close(); await Promise.all(pending); if (decErr) throw decErr;
    if (checked < toCheck.length) throw new Error('فحص اللوحات ما اكتمل');
    // a leak becomes a pinned box for ±0.25 s around its moment (not interpolated: nothing can drag it off the plate)
    for (const l of leaks) (pinned[l.assetId] = pinned[l.assetId] || []).push(l);
    return leaks.length;
  };

  await picturePass();
  for (let round = 0; round < 5; round++) {
    const found = await checkOutput();
    if (!found) break;
    if (round === 4) { const e = new Error('لوحة سيارة ما زالت ظاهرة بعد 5 محاولات تمويه — راجع اللقطة يدوياً (التمويه اليدوي)'); e.privacy = true; throw e; }
    await picturePass();
  }

  // ---- sound, mixed offline ----
  onProgress(0.92, 'الصوت');
  const SR = 48000, len = Math.ceil(total * SR);
  const oac = new OfflineAudioContext(2, len, SR);
  const voice = oac.createGain(); voice.gain.value = plan.audio?.original === false ? 0 : plan.audio?.original_volume ?? 0.9;
  let chain = voice;
  if (plan.audio?.enhance !== false) {
    const hp = oac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90;
    const comp = oac.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    voice.connect(hp); hp.connect(comp); chain = comp;
  }
  chain.connect(oac.destination);
  let hasVoice = false;
  if (plan.audio?.original !== false) {
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i], a = assets[c.asset_id];
      if (a.media !== 'video' || (c.speed || 1) < 0.95) continue; // slow-motion shots carry the music only (no deep, dragged voices)
      const buf = await decodeAudioOf(a.url, oac);
      if (!buf || c.in >= buf.duration) continue;
      const src = oac.createBufferSource(); src.buffer = buf; src.playbackRate.value = c.speed || 1;
      // 15 ms fades at the cuts: no clicks
      const g = oac.createGain(); const t0 = starts[i], d = durOf(c);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + 0.015); g.gain.setValueAtTime(1, Math.max(t0 + 0.015, t0 + d - 0.015)); g.gain.linearRampToValueAtTime(0, t0 + d);
      src.connect(g); g.connect(voice);
      src.start(t0, c.in, Math.min(c.out - c.in, buf.duration - c.in));
      hasVoice = true;
    }
  }
  if (musicUrl) {
    const mb = await decodeAudioOf(musicUrl, oac);
    if (mb) {
      const g = oac.createGain();
      const vol = (plan.audio?.music_volume ?? 0.35) * (plan.audio?.duck && hasVoice ? 0.7 : 1);
      g.gain.setValueAtTime(0, 0); g.gain.linearRampToValueAtTime(vol, 0.3);
      g.gain.setValueAtTime(vol, Math.max(0.3, total - 0.8)); g.gain.linearRampToValueAtTime(0, total);
      const src = oac.createBufferSource(); src.buffer = mb; src.loop = true; src.connect(g); g.connect(oac.destination); src.start(0);
    }
  }
  const mixed = await oac.startRendering();
  const aChunks = []; let aDesc = null, aErr = null;
  const aenc = new AudioEncoder({
    output: (c, m) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); aChunks.push({ data: d, timestamp: c.timestamp, duration: c.duration }); if (m?.decoderConfig?.description) aDesc = m.decoderConfig.description; },
    error: (e) => { aErr = e; },
  });
  aenc.configure({ codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: 160000 });
  const L = mixed.getChannelData(0), R = mixed.getChannelData(1);
  for (let i = 0; i < len; i += 1024) {
    const n = Math.min(1024, len - i), buf = new Float32Array(n * 2);
    buf.set(L.subarray(i, i + n), 0); buf.set(R.subarray(i, i + n), n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i * 1e6) / SR), data: buf });
    aenc.encode(ad); ad.close();
  }
  await aenc.flush(); aenc.close();
  if (aErr) throw aErr;

  onProgress(0.97, 'حفظ الملف');
  const bytes = muxMP4({ video: { width: W, height: H, description: vDesc, chunks: vChunks }, audio: { sampleRate: SR, channels: 2, bitrate: 160000, description: aDesc, chunks: aChunks } });
  mirror();
  onProgress(1, 'تم');
  return { blob: new Blob([bytes], { type: 'video/mp4' }), mime: 'video/mp4', seconds: total, ext: 'mp4', frames: frameNo, exact: true, platesChecked: !!detect || plan.blur?.plates === false };
}

/**
 * plan: edit plan from Sara; assets: { [id]: {url, media} }; brand: brand kit; logoUrl, musicUrl optional
 * opts: { preview: canvas to mirror into, onProgress(p, label), quality: 'hd'|'fast' }
 * → { blob, mime, seconds }
 * Uses the exact (WebCodecs) renderer when the browser has it (Chrome / Edge); otherwise records in real time.
 */
export async function render(plan, assets, opts = {}) {
  const sup = opts.realtime ? null : await exactSupport;
  if (sup) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await renderExact(plan, assets, opts, sup); }
      catch (e) {
        // Chrome can take a codec back from a background page: start again (at most 3 attempts)
        if ((e?.name === 'QuotaExceededError' || /reclaim/i.test(e?.message || '')) && attempt < 2) {
          opts.onProgress?.(0, 'المتصفح أوقف المُرمِّز — نعيد التصدير من الأول');
          continue;
        }
        if (e?.privacy) throw e; // the plain recorder can't check its output: never publish around a privacy failure
        console.warn('exact render failed — falling back to real-time recording', e);
        break;
      }
    }
  }
  return renderRealtime(plan, assets, opts);
}

/** real-time fallback (browsers without WebCodecs): plays the plan into a canvas and records it */
async function renderRealtime(plan, assets, { brand = {}, logoUrl = null, musicUrl = null, preview = null, onProgress = () => {}, quality = 'hd' } = {}) {
  if (typeof MediaRecorder === 'undefined') throw new Error('هذا المتصفح لا يدعم تصدير الفيديو — استخدم Chrome أو Edge');
  const [W0, H0] = plan.size || [1080, 1920];
  const k = quality === 'fast' ? 0.5 : 1;
  const W = Math.round(W0 * k / 2) * 2, H = Math.round(H0 * k / 2) * 2;
  const canvas = cnv(W, H), ctx = canvas.getContext('2d');
  const tmp = cnv(W, H), tctx = tmp.getContext('2d'); // last frame (for fades)
  const colors = plan.brand?.colors || brand.colors || { gold: '#C9A227', text: '#fff', bg: '#0B0B0D' };
  const font = (px, w = 800) => `${w} ${Math.round(px * k)}px ${plan.caption_style?.font || 'Cairo'}, "Segoe UI", Tahoma, sans-serif`;
  const filter = `brightness(${plan.color?.brightness || 1}) contrast(${plan.color?.contrast || 1}) saturate(${plan.color?.saturate || 1})${plan.color?.warmth > 0 ? ` sepia(${Math.min(0.5, plan.color.warmth)})` : ""}`;
  const logo = plan.brand?.logo && logoUrl ? await loadImage(logoUrl).catch(() => null) : null;
  const detect = plan.blur?.plates !== false ? await loadPlateDetector() : false;

  // plates are found BEFORE recording (and before the audio clock starts) — no model runs inside the frame loop,
  // so the export stays smooth. Adaptive: a scan every 0.5 s, and more scans only where a plate moved, appeared or left.
  const det = cnv(640, 360), dctx = det.getContext('2d', { willReadFrequently: true });
  const track = {};
  if (detect) {
    const todo = (plan.clips || []).filter((c) => assets[c.asset_id]?.media === 'video');
    const span = todo.reduce((acc, c) => acc + (c.out - c.in), 0) || 1;
    let doneS = 0;
    for (const c of todo) {
      const v = await loadVideo(assets[c.asset_id].url + (assets[c.asset_id].url.includes('?') ? '&' : '?') + 'scan=1', { muted: true });
      const list = (track[c.asset_id] = track[c.asset_id] || []);
      const at = async (t) => {
        t = Math.max(0, Math.min(t, (v.duration || t + 1) - 0.05));
        const hit = list.find((x) => Math.abs(x.t - t) < 0.04);
        if (hit) return hit;
        await seek(v, t);
        const e = { t, boxes: await scanVisible(v, W, H, detect, filter) };
        list.push(e); return e;
      };
      const same = (p, q) => p.boxes.length === q.boxes.length && p.boxes.every((x) => q.boxes.some((y) => Math.abs(x.x0 - y.x0) + Math.abs(x.y0 - y.y0) + Math.abs(x.x1 - y.x1) + Math.abs(x.y1 - y.y1) < 0.06));
      const refine = async (p, q) => { if (q.t - p.t <= 0.13 || same(p, q)) return; const m = await at((p.t + q.t) / 2); await refine(p, m); await refine(m, q); };
      const STEP = 0.5;
      let prev = await at(c.in - 0.1);
      for (let t = c.in - 0.1 + STEP; ; t += STEP) {
        const cur = await at(Math.min(t, c.out + 0.1));
        await refine(prev, cur);
        prev = cur;
        doneS = Math.min(span, doneS + STEP); onProgress(0, `سارة تتتبع اللوحات… ${Math.round((doneS / span) * 100)}%`);
        if (t >= c.out + 0.1) break;
      }
      list.sort((x, y) => x.t - y.t);
      v.removeAttribute('src'); v.load();
    }
  }

  // ---- audio graph ----
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  const voice = ac.createGain(); voice.gain.value = plan.audio?.original === false ? 0 : plan.audio?.original_volume ?? 0.9;
  let chain = voice;
  if (plan.audio?.enhance !== false) { // light clean-up: cut rumble/wind, even out the level
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
    voice.connect(hp); hp.connect(comp); chain = comp;
  }
  chain.connect(dest);
  let music = null;
  if (musicUrl) {
    try {
      const buf = await ac.decodeAudioData(await (await fetch(musicUrl, { credentials: 'same-origin' })).arrayBuffer());
      const g = ac.createGain(); g.gain.value = (plan.audio?.music_volume ?? 0.35) * (plan.audio?.duck && plan.audio?.original !== false ? 0.7 : 1);
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(g); g.connect(dest);
      music = { src, g };
    } catch { /* music is optional */ }
  }

  const stream = canvas.captureStream(plan.fps || 30);
  for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
  const mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: quality === 'fast' ? 3e6 : 8e6, audioBitsPerSecond: 160000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));

  const total = (plan.clips || []).reduce((a, c) => a + (c.out - c.in) / (c.speed || 1), 0) + (plan.brand?.outro ? 2 : 0);
  let tl = 0; // timeline seconds
  const mirror = () => { if (preview) { const p = preview.getContext('2d'); p.drawImage(canvas, 0, 0, preview.width, preview.height); } };

  const drawOverlay = (t) => {
    // brand frame
    if (plan.brand?.frame) { ctx.save(); ctx.strokeStyle = colors.gold; ctx.lineWidth = 6 * k; ctx.globalAlpha = 0.9; ctx.strokeRect(22 * k, 22 * k, W - 44 * k, H - 44 * k); ctx.restore(); }
    if (logo) { const lw = 150 * k, lh = lw * (logo.naturalHeight / logo.naturalWidth); ctx.globalAlpha = 0.92; ctx.drawImage(logo, W - lw - 46 * k, 46 * k, lw, lh); ctx.globalAlpha = 1; }
    else if (plan.brand?.logo) { ctx.save(); ctx.font = font(34, 900); ctx.fillStyle = colors.gold; ctx.textAlign = 'right'; ctx.direction = 'rtl'; ctx.fillText(brand.name || 'الراشد', W - 50 * k, 90 * k); ctx.restore(); }
    // captions
    const cap = (plan.captions || []).find((c) => t >= c.t0 && t < c.t1);
    if (cap?.text) {
      const hook = cap.style === 'hook';
      const size = (plan.caption_style?.size || 64) * (hook ? 1.18 : 1);
      ctx.save(); ctx.font = font(size, 900); ctx.direction = 'rtl'; ctx.textAlign = 'center';
      const lines = wrap(ctx, cap.text, W * 0.82);
      const lh = size * k * 1.28, bh = lines.length * lh + 36 * k, y0 = hook ? H * 0.16 : H * 0.70;
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 64 * k;
      ctx.fillStyle = plan.caption_style?.box || 'rgba(0,0,0,.55)'; roundRect(ctx, (W - bw) / 2, y0 - 18 * k, bw, bh, 22 * k); ctx.fill();
      if (hook) { ctx.fillStyle = colors.gold; ctx.fillRect((W - bw) / 2 + 24 * k, y0 + bh - 26 * k, bw - 48 * k, 5 * k); }
      ctx.fillStyle = hook ? colors.gold2 || colors.gold : plan.caption_style?.color || '#fff';
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8 * k;
      lines.forEach((l, i) => ctx.fillText(l, W / 2, y0 + lh * (i + 0.78)));
      ctx.restore();
    }
  };

  // privacy blur on the finished frame, region by region: shrink the area to a few pixels (detail is gone), scale back smoothly.
  // Works on a tiny canvas, so it stays real-time even on 4K footage with several plates.
  const bc = cnv(8, 8), bctx = bc.getContext('2d');
  const blurRegions = (src, r, regions, sw, sh) => {
    for (const b of regions) {
      const pw = (b.x1 - b.x0) * b.pad, ph = (b.y1 - b.y0) * b.pad;
      let x = r.x + (b.x0 - pw) * sw * r.s, y = r.y + (b.y0 - ph) * sh * r.s, w = (b.x1 - b.x0 + 2 * pw) * sw * r.s, h = (b.y1 - b.y0 + 2 * ph) * sh * r.s;
      const x0 = Math.max(0, x), y0 = Math.max(0, y); w = Math.min(W, x + w) - x0; h = Math.min(H, y + h) - y0; x = x0; y = y0;
      if (w < 2 || h < 2) continue;
      const m = Math.max(6, Math.min(w, h) * 0.25);
      const sx = Math.max(0, x - m), sy = Math.max(0, y - m), sW = Math.min(W, x + w + m) - sx, sH = Math.min(H, y + h + m) - sy;
      const cell = Math.max(10, Math.min(w, h) / 5); // ≥ 1/5 of the plate per cell: characters end up under one pixel
      const tw = Math.max(2, Math.round(sW / cell)), th = Math.max(2, Math.round(sH / cell));
      if (bc.width !== tw || bc.height !== th) { bc.width = tw; bc.height = th; }
      bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'medium';
      bctx.clearRect(0, 0, tw, th); bctx.drawImage(canvas, sx, sy, sW, sH, 0, 0, tw, th);
      ctx.save(); ctx.beginPath(); roundRect(ctx, x, y, w, h, Math.min(w, h) * 0.2); ctx.clip();
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bc, 0, 0, tw, th, sx, sy, sW, sH);
      ctx.restore();
    }
  };

  const tracked = (id, t) => {
    const list = track[id];
    if (!list?.length) return [];
    let i = list.findIndex((x) => x.t > t);
    if (i === -1) i = list.length;
    const a = list[i - 1], b = list[i];
    if (!a || !b) return (a || b).boxes;
    const k = (t - a.t) / Math.max(0.01, b.t - a.t);
    const cx = (q) => [(q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2];
    const out = [], usedB = new Set();
    for (const p of a.boxes) {
      const [px, py] = cx(p);
      let best = -1, bd = 0.12;
      b.boxes.forEach((q, j) => { if (usedB.has(j)) return; const [qx, qy] = cx(q); const d = Math.hypot(px - qx, py - qy); if (d < bd) { bd = d; best = j; } });
      if (best >= 0) { usedB.add(best); const q = b.boxes[best]; out.push({ x0: p.x0 + (q.x0 - p.x0) * k, y0: p.y0 + (q.y0 - p.y0) * k, x1: p.x1 + (q.x1 - p.x1) * k, y1: p.y1 + (q.y1 - p.y1) * k, pad: 0.3 }); }
      else out.push(p); // a plate leaving the frame stays covered until the next scan
    }
    b.boxes.forEach((q, j) => { if (!usedB.has(j)) out.push(q); }); // a plate entering is covered from the scan before
    return out;
  };

  const pending = {};
  const prepare = (i) => {
    const c = plan.clips?.[i], a = c && assets[c.asset_id];
    if (!a) return Promise.resolve(null);
    return (pending[i] = pending[i] || (a.media === 'image' ? loadImage(a.url) : loadVideo(a.url + (a.url.includes('?') ? '&' : '?') + 'clip=' + i, { muted: false }).then(async (v) => { await seek(v, c.in); return v; })));
  };
  await prepare(0).catch(() => null); // the first clip is ready before the first frame is recorded
  const dbg = (typeof window !== 'undefined' && window.__rlog) || null;
  const T0 = performance.now(); const mark = (m) => dbg && dbg.push([+((performance.now() - T0) / 1000).toFixed(2), m]);
  rec.start(500);
  if (music) music.src.start();
  if (ac.state === 'suspended') await ac.resume();

  // the recorder only runs while a real, moving picture is on the canvas: it waits (paused) while a clip loads,
  // seeks or the decoder stalls, so the export never has frozen frames and the timing matches the plan
  const hold = () => { if (rec.state === 'recording') rec.pause(); };
  const go = () => { if (rec.state === 'paused') rec.resume(); };
  hold();
  for (let i = 0; i < (plan.clips || []).length; i++) {
    const c = plan.clips[i];
    const a = assets[c.asset_id];
    if (!a) continue;
    const dur = (c.out - c.in) / (c.speed || 1);
    const fadeMs = i > 0 && plan.transition === 'fade' ? plan.transition_ms || 350 : 0;
    if (fadeMs) tctx.drawImage(canvas, 0, 0);
    // the next clip loads only now (the recorder is paused meanwhile): decoding two videos at once starves the encoder
    const ready = prepare(i);
    if (a.media === 'image') {
      const im = await ready;
      go();
      const t0 = performance.now();
      await new Promise((resolve) => {
        const frame = () => {
          const el = (performance.now() - t0) / 1000;
          const z = plan.zoom ? 1 + 0.08 * (el / dur) : 1;
          const r = coverRect(im.naturalWidth, im.naturalHeight, W, H, z);
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
          ctx.filter = filter; ctx.drawImage(im, r.x, r.y, r.w, r.h); ctx.filter = 'none';
          blurRegions(im, r, boxesAt(plan, c.asset_id, 0), im.naturalWidth / 1, im.naturalHeight / 1);
          if (fadeMs && el * 1000 < fadeMs) { ctx.globalAlpha = 1 - (el * 1000) / fadeMs; ctx.drawImage(tmp, 0, 0); ctx.globalAlpha = 1; }
          drawOverlay(tl + el); mirror();
          onProgress((tl + el) / total, `لقطة ${i + 1} من ${plan.clips.length}`);
          if (el >= dur) resolve(); else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
    } else {
      const v = await ready;
      const srcNode = ac.createMediaElementSource(v); srcNode.connect(voice);
      v.playbackRate = c.speed || 1;
      mark('play ' + i + ' ready=' + v.readyState);
      hold();
      await v.play();
      mark('playing ' + i);
      const t0 = performance.now();
      let lastCT = -1, lastAdv = 0, drewOnce = false, nRec = 0, nHeld = 0;
      await new Promise((resolve) => {
        const frame = () => {
          const now = performance.now();
          const ct = v.currentTime;
          if (ct !== lastCT) { lastCT = ct; lastAdv = now; }
          const stalled = v.seeking || v.readyState < 3 || now - lastAdv > 90;
          if (stalled && !(v.currentTime >= c.out - 0.02 || v.ended)) {
            hold(); nHeld++;
            if (now - t0 > (dur + 15) * 1000) { v.pause(); mark('gave up ' + i); resolve(); return; }
            if (drewOnce) { requestAnimationFrame(frame); return; }
          } else { go(); nRec++; }
          drewOnce = true;
          const el = Math.max(0, (ct - c.in) / (c.speed || 1)); // media time: captions and zoom follow the picture, not the clock
          const z = plan.zoom ? 1 + 0.05 * Math.min(1, el / Math.max(0.5, dur)) : 1;
          const r = coverRect(v.videoWidth, v.videoHeight, W, H, z);
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
          ctx.filter = filter; ctx.drawImage(v, r.x, r.y, r.w, r.h); ctx.filter = 'none';
          // plates: the AI boxes (sampled each second) + the on-device scans (5 a second, interpolated)
          blurRegions(v, r, [...boxesAt(plan, c.asset_id, v.currentTime), ...tracked(c.asset_id, v.currentTime)], v.videoWidth, v.videoHeight);
          if (fadeMs && el * 1000 < fadeMs) { ctx.globalAlpha = 1 - (el * 1000) / fadeMs; ctx.drawImage(tmp, 0, 0); ctx.globalAlpha = 1; }
          drawOverlay(tl + el); mirror();
          onProgress((tl + el) / total, `لقطة ${i + 1} من ${plan.clips.length}`);
          if (v.currentTime >= c.out - 0.02 || v.ended) { v.pause(); hold(); mark(`end ${i} rec=${nRec} held=${nHeld} state=${rec.state} real=${((now - t0) / 1000).toFixed(2)} dur=${dur.toFixed(2)} ct=${v.currentTime.toFixed(2)}`); resolve(); } else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      srcNode.disconnect(); v.removeAttribute('src'); v.load();
    }
    tl += dur;
  }
  // outro: brand card
  go();
  if (plan.brand?.outro) {
    const t0 = performance.now();
    await new Promise((resolve) => {
      const frame = () => {
        const el = (performance.now() - t0) / 1000;
        ctx.fillStyle = colors.bg || '#0B0B0D'; ctx.fillRect(0, 0, W, H);
        const g = ctx.createRadialGradient(W / 2, H * 0.42, 10, W / 2, H * 0.42, W * 0.8); g.addColorStop(0, 'rgba(201,162,39,.28)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = Math.min(1, el / 0.4);
        if (logo) { const lw = W * 0.38, lh = lw * (logo.naturalHeight / logo.naturalWidth); ctx.drawImage(logo, (W - lw) / 2, H * 0.40 - lh / 2, lw, lh); }
        else { ctx.font = font(120, 900); ctx.fillStyle = colors.gold; ctx.textAlign = 'center'; ctx.direction = 'rtl'; ctx.fillText(brand.name || 'الراشد', W / 2, H * 0.43); }
        ctx.font = font(46, 700); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.direction = 'rtl';
        wrap(ctx, plan.brand.outro_text || brand.outro_text || '', W * 0.84).forEach((l, i) => ctx.fillText(l, W / 2, H * 0.58 + i * 62 * k));
        ctx.globalAlpha = 1;
        if (plan.brand?.frame) { ctx.strokeStyle = colors.gold; ctx.lineWidth = 6 * k; ctx.strokeRect(22 * k, 22 * k, W - 44 * k, H - 44 * k); }
        mirror(); onProgress((tl + el) / total, 'الخاتمة');
        if (el >= 2) resolve(); else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }
  if (music) { music.g.gain.setTargetAtTime(0, ac.currentTime, 0.15); await new Promise((r) => setTimeout(r, 400)); }
  rec.stop();
  await stopped;
  if (music) try { music.src.stop(); } catch {}
  await ac.close();
  const type = (mime || 'video/webm').split(';')[0];
  onProgress(1, 'تم');
  return { blob: new Blob(chunks, { type }), mime: type, seconds: total, ext: type === 'video/mp4' ? 'mp4' : 'webm', platesChecked: plan.blur?.plates === false };
}

/** cover image: a frame of the hook clip + the title in the brand style */
export async function renderCover(plan, assets, { brand = {}, logoUrl = null } = {}) {
  const [W, H] = plan.size || [1080, 1920];
  const c = cnv(W, H), ctx = c.getContext('2d');
  const colors = plan.brand?.colors || brand.colors || { gold: '#C9A227' };
  const clip = plan.clips?.[0];
  const a = clip && assets[clip.asset_id];
  ctx.fillStyle = colors.bg || '#0B0B0D'; ctx.fillRect(0, 0, W, H);
  if (a) {
    let src, sw, sh;
    if (a.media === 'image') { src = await loadImage(a.url); sw = src.naturalWidth; sh = src.naturalHeight; }
    else { src = await loadVideo(a.url); await seek(src, clip.in + Math.min(0.6, (clip.out - clip.in) / 2)); sw = src.videoWidth; sh = src.videoHeight; }
    const r = coverRect(sw, sh, W, H);
    ctx.filter = `brightness(${(plan.color?.brightness || 1) * 0.85}) contrast(${plan.color?.contrast || 1}) saturate(${plan.color?.saturate || 1})`;
    ctx.drawImage(src, r.x, r.y, r.w, r.h); ctx.filter = 'none';
    const tiny = cnv(8, 8), hide = (x, y, w, h, pad) => {
      x = Math.max(0, x - w * pad); y = Math.max(0, y - h * pad); w = Math.min(W - x, w * (1 + 2 * pad)); h = Math.min(H - y, h * (1 + 2 * pad));
      if (w < 2 || h < 2) return;
      const cell = Math.max(10, Math.min(w, h) / 5); tiny.width = Math.max(2, Math.round(w / cell)); tiny.height = Math.max(2, Math.round(h / cell));
      const tc = tiny.getContext('2d'); tc.drawImage(c, x, y, w, h, 0, 0, tiny.width, tiny.height);
      ctx.imageSmoothingEnabled = true; ctx.drawImage(tiny, 0, 0, tiny.width, tiny.height, x, y, w, h);
    };
    const srcT = a.media === 'image' ? 0 : src.currentTime, detect = plan.blur?.plates !== false ? await loadPlateDetector() : false;
    // no detector → no cover: a cover that was never checked for plates must not go out by itself
    if (plan.blur?.plates !== false && !detect) return null;
    for (const b of [...boxesAt(plan, clip.asset_id, srcT), ...(detect ? await scanVisible(src, W, H, detect) : [])]) hide(r.x + b.x0 * sw * r.s, r.y + b.y0 * sh * r.s, (b.x1 - b.x0) * sw * r.s, (b.y1 - b.y0) * sh * r.s, b.pad ?? 0.3);
    if (detect) { // and the finished picture once more
      const q = 640 / Math.max(W, H), sm = cnv(Math.round(W * q), Math.round(H * q)); sm.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0, sm.width, sm.height);
      for (const b of await detect(sm)) hide(b.x0 / q, b.y0 / q, (b.x1 - b.x0) / q, (b.y1 - b.y0) / q, 0.35);
    }
  }
  const grad = ctx.createLinearGradient(0, H * 0.45, 0, H); grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,.85)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  ctx.font = `900 ${Math.round(W * 0.085)}px Cairo, "Segoe UI", Tahoma, sans-serif`; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.direction = 'rtl';
  const lines = wrap(ctx, plan.cover?.title || '', W * 0.84);
  lines.forEach((l, i) => ctx.fillText(l, W / 2, H * 0.76 + i * W * 0.1));
  ctx.fillStyle = colors.gold; ctx.fillRect(W * 0.3, H * 0.76 + lines.length * W * 0.1 - W * 0.04, W * 0.4, 8);
  const logo = logoUrl ? await loadImage(logoUrl).catch(() => null) : null;
  if (logo) { const lw = W * 0.2; ctx.drawImage(logo, W - lw - 50, 60, lw, lw * (logo.naturalHeight / logo.naturalWidth)); }
  if (plan.brand?.frame) { ctx.strokeStyle = colors.gold; ctx.lineWidth = 6; ctx.strokeRect(22, 22, W - 44, H - 44); }
  return new Promise((r) => c.toBlob((b) => r(b), 'image/jpeg', 0.9));
}
