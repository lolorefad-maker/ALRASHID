// Turns what an ANPR camera sends into ONE shape, whatever the brand:
//   { heartbeat } or { plate, direction, at, confidence, vehicle: {make, model, color, body, year}, image }
// Not tied to a model: Hikvision-style XML (alone or inside a multipart form), Dahua-style JSON, Milesight-style JSON and any
// JSON with recognisable field names. Built from public documentation — every real camera must still be tested on site.
const low = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/** multipart/form-data and multipart/mixed → parts */
export function parseMultipart(buf, contentType) {
  const m = String(contentType).match(/boundary="?([^";,\s]+)"?/i);
  if (!m) return [];
  const b = Buffer.from('--' + m[1]), parts = [];
  let i = buf.indexOf(b);
  while (i >= 0 && parts.length < 20) {
    const start = i + b.length, next = buf.indexOf(b, start);
    if (next < 0) break;
    const seg = buf.subarray(start, next), h = seg.indexOf('\r\n\r\n');
    if (h >= 0) {
      const head = seg.subarray(0, h).toString('utf8');
      let body = seg.subarray(h + 4);
      if (body.length >= 2 && body[body.length - 2] === 13 && body[body.length - 1] === 10) body = body.subarray(0, body.length - 2);
      parts.push({ name: head.match(/\bname="([^"]*)"/i)?.[1] || '', filename: head.match(/filename="([^"]*)"/i)?.[1] || '', type: (head.match(/content-type:\s*([^\r\n;]+)/i)?.[1] || '').trim().toLowerCase(), body });
    }
    i = next;
  }
  return parts;
}
const isJpeg = (b) => b.length > 100 && b[0] === 0xff && b[1] === 0xd8;
const isPng = (b) => b.length > 100 && b[0] === 0x89 && b[1] === 0x50;
const toDataUrl = (b) => (isJpeg(b) ? 'data:image/jpeg;base64,' + b.toString('base64') : isPng(b) ? 'data:image/png;base64,' + b.toString('base64') : null);
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** first value of a tag, ignoring namespaces */
const tag = (xml, name) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${name}>`, 'i')); return m ? unxml(m[1]).trim() || null : null; };

/** a time in the camera's words → local 'YYYY-MM-DD HH:MM:SS' (centre time); null when unusable */
export function cameraTime(t) {
  if (t == null || t === '') return null;
  if (/^\d{10}(\d{3})?$/.test(String(t))) { const d = new Date(Number(t) * (String(t).length === 10 ? 1000 : 1)); return fmt(d); }
  const s = String(t).trim().replace(/\//g, '-').replace(' ', 'T');
  const m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  if (!m[3]) return `${m[1]} ${m[2]}`; // no zone written = the camera's own clock
  const d = new Date(`${m[1]}T${m[2]}${m[3].toUpperCase() === 'Z' ? 'Z' : m[3].includes(':') ? m[3] : m[3].slice(0, 3) + ':' + m[3].slice(3)}`);
  return Number.isNaN(+d) ? null : fmt(d);
}
const p2 = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

/** 0–1 whatever the camera's scale (0–1, 0–100, 0–1000); null when it says nothing */
export function confidence(v) {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n) || n < 0) return null;
  return Math.min(1, n <= 1 ? n : n <= 100 ? n / 100 : n / 1000);
}
const COLORS = { white: 'أبيض', black: 'أسود', gray: 'رمادي', grey: 'رمادي', silver: 'فضي', red: 'أحمر', darkred: 'أحمر', blue: 'أزرق', darkblue: 'أزرق', deepblue: 'أزرق', green: 'أخضر', yellow: 'أصفر', brown: 'بني', orange: 'برتقالي', gold: 'ذهبي', golden: 'ذهبي', beige: 'بيج', pink: 'زهري', purple: 'بنفسجي', cyan: 'سماوي' };
const BODY = { car: 'sedan', sedan: 'sedan', saloon: 'sedan', smallcar: 'sedan', hatchback: 'small', compact: 'small', suv: 'suv', suvmpv: 'suv', crossover: 'suv', mpv: 'van', van: 'van', minivan: 'van', bus: 'van', minibus: 'van', truck: 'truck', pickup: 'truck', pickuptruck: 'truck', lighttruck: 'truck', heavytruck: 'truck' };
const word = (v) => { const s = String(v ?? '').trim(); return !s || /^(unknown|other|others|none|null|n\/?a|-|0|undefined|unrecognized)$/i.test(s) || /^\d+$/.test(s) ? null : s.slice(0, 60); }; // a bare number is a vendor code, not a name
const vehicleOf = ({ make, model, color, body, year }) => {
  const v = { make: word(make), model: word(model), color: COLORS[low(color ?? '')] || null, body: BODY[low(body ?? '')] || null, year: /^(19|20)\d\d$/.test(String(year)) ? Number(year) : null };
  return Object.values(v).some(Boolean) ? v : null;
};
const dirOf = (v) => { const s = low(v ?? ''); return ['in', 'enter', 'entry', 'entrance'].includes(s) ? 'in' : ['out', 'exit', 'leave'].includes(s) ? 'out' : null; }; // approach/away depend on mounting → the camera's own setting in the system decides
const noPlate = (p) => { const s = String(p ?? '').trim(); return !s || /^(unknown|noplate|no plate|none|null|unlicensed|n\/?a|-+|0+)$/i.test(s) ? null : s.slice(0, 24); };

function fromXml(xml) {
  const type = low(tag(xml, 'eventType') || '');
  const plate = tag(xml, 'licensePlate') ?? tag(xml, 'originalLicensePlate') ?? tag(xml, 'plateNumber');
  if (plate == null && !/anpr|vehicle|lpr/.test(type)) return { heartbeat: true };
  return { plate: noPlate(plate), at: tag(xml, 'dateTime') || tag(xml, 'captureTime'), confidence: confidence(tag(xml, 'confidenceLevel') ?? tag(xml, 'confidence')), direction: dirOf(tag(xml, 'direction')),
    vehicle: vehicleOf({ make: tag(xml, 'vehicleBrand') || tag(xml, 'brand'), model: tag(xml, 'vehicleModelName') || tag(xml, 'subBrand'), color: tag(xml, 'vehicleColor') || (xml.match(/<vehicleInfo>[\s\S]*?<\/vehicleInfo>/i) ? tag(xml.match(/<vehicleInfo>[\s\S]*?<\/vehicleInfo>/i)[0], 'color') : null), body: tag(xml, 'vehicleType') }) };
}

// field names seen across cameras (compared without case / punctuation)
const KEYS = {
  plate: ['plate', 'platenumber', 'licenseplate', 'licenseplatenumber', 'plateno', 'platetext', 'plateutf8', 'lpr', 'number', 'platenum'],
  at: ['time', 'at', 'datetime', 'timestamp', 'snaptime', 'capturetime', 'eventtime', 'utc', 'epochstart', 'capturetimestamp'],
  confidence: ['confidence', 'plateconfidence', 'confidencelevel', 'score', 'accuracy'],
  direction: ['direction', 'movedirection', 'drivingdirection'],
  make: ['make', 'vehiclebrand', 'vehiclemake', 'brand', 'manufacturer', 'vehiclesign', 'carbrand', 'logo'],
  model: ['model', 'vehiclemodel', 'vehicleseries', 'subbrand', 'series', 'carmodel'],
  color: ['vehiclecolor', 'vehiclecolour', 'carcolor', 'color', 'colour'],
  body: ['vehicletype', 'vehicleclass', 'cartype', 'body', 'bodytype', 'classification', 'vehiclecategory'],
  year: ['year', 'vehicleyear', 'modelyear'],
  image: ['image', 'fullimage', 'evidenceimage', 'normalpic', 'overviewimage', 'vehicleimage', 'picture', 'snapshot', 'backgroundimage', 'vehiclepic', 'cutoutpic'],
};
function find(obj, names, ok) {
  const queue = [[obj, 0, '']]; // breadth first: the outer field wins over one nested deeper
  while (queue.length) {
    const [o, d, parent] = queue.shift();
    if (!o || typeof o !== 'object') continue;
    for (const n of names) for (const [k, v] of Object.entries(o)) if (low(k) === n && ok(v, parent)) return v;
    if (d < 6) for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') queue.push([v, d + 1, low(k)]);
  }
  return undefined;
}
const scalar = (v) => (typeof v === 'string' && v.length < 200) || typeof v === 'number';
function jsonImage(o) {
  const v = find(o, KEYS.image, (x) => (typeof x === 'string' && x.length > 200) || (x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).some((y) => typeof y === 'string' && y.length > 200)));
  const s = v && typeof v === 'object' ? Object.values(v).find((y) => typeof y === 'string' && y.length > 200) : v;
  return s ? toDataUrl(Buffer.from(String(s).replace(/^data:image\/\w+;base64,/, ''), 'base64')) : null;
}
function fromJson(o) {
  const g = (k, extra = () => true) => find(o, KEYS[k], (v, parent) => scalar(v) && extra(parent));
  const plate = g('plate'), at = g('at');
  const isBeat = /heartbeat|keepalive|alive/i.test(String(o.event ?? o.type ?? o.eventType ?? '')) || (plate === undefined && !jsonImage(o));
  if (isBeat) return { heartbeat: true };
  return { plate: noPlate(plate), at, confidence: confidence(g('confidence')), direction: dirOf(g('direction')),
    vehicle: vehicleOf({ make: g('make'), model: g('model'), color: g('color', (p) => !/plate/.test(p)), body: g('body', (p) => !/plate/.test(p)), year: g('year') }), image: jsonImage(o) };
}

/** request → { format, events: [...] }. Throws with a readable reason when nothing can be understood. */
export function adapt(contentType, raw) {
  const ct = String(contentType || '').toLowerCase();
  const text = (b) => b.toString('utf8').replace(/^\uFEFF/, '').trim();
  const one = (s) => {
    if (s.startsWith('<')) return { format: 'xml', events: [fromXml(s)] };
    if (/^[[{]/.test(s)) { const j = JSON.parse(s); const list = Array.isArray(j) ? j : Array.isArray(j.events) ? j.events : [j]; return { format: 'json', events: list.slice(0, 50).map(fromJson) }; }
    return null;
  };
  if (!raw?.length) return { format: 'empty', events: [{ heartbeat: true }] };
  if (ct.startsWith('multipart/')) {
    const parts = parseMultipart(raw, contentType);
    let out = null; const pics = [];
    for (const p of parts) {
      if (isJpeg(p.body) || isPng(p.body)) { pics.push(p); continue; }
      try { out ||= one(text(p.body)); } catch { /* another part may be the readable one */ }
    }
    if (!out) throw new Error('وصلت رسالة من الكاميرا بدون بيانات مفهومة (multipart)');
    // the whole-car photo is the big one; the small one is the plate close-up
    const best = pics.sort((a, b) => /plate|licen/i.test(a.name + a.filename) - /plate|licen/i.test(b.name + b.filename) || b.body.length - a.body.length)[0];
    if (best && out.events[0] && !out.events[0].heartbeat) out.events[0].image ||= toDataUrl(best.body);
    return { ...out, format: 'multipart-' + out.format };
  }
  const out = one(text(raw));
  if (!out) throw new Error('صيغة غير معروفة من الكاميرا');
  return out;
}

/** a plate printed without its dash: "1234567" → 12-34567, "123456" is ambiguous (1-23456 or 12-3456) → candidates */
export function plateCandidates(rawPlate, normalize) {
  const p = normalize(rawPlate), re = /^\d{1,2}-\d{4,5}$/;
  if (re.test(p)) return [p];
  const d = p.replace(/[A-Z-]/g, ''); // country letters such as JOR / HKJ
  return [2, 1].map((n) => d.slice(0, n) + '-' + d.slice(n)).filter((x) => re.test(x));
}
