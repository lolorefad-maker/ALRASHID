// Shared small helpers
/** a product/service photo: '' clears it; otherwise a small data URL (the browser resizes before upload) */
export function cleanImage(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v);
  if (s.startsWith('/api/img/')) return undefined; // unchanged (the form echoes the current URL back)
  if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(s) || s.length > 600000) { const e = new Error('الصورة غير صالحة أو كبيرة جداً'); e.status = 400; throw e; }
  return s;
}
/** replace the stored photo by a URL the browser can cache */
export function withImageUrl(row, kind) {
  if (!row) return row;
  if (row.image) row.image = `/api/img/${kind}/${row.id}?v=${row.image.length}`;
  return row;
}
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** every product has a code even when its box has none: an in-store EAN-13 built from its number (prefix 29 is reserved for shops) */
export function internalCode(id) { const d = '29' + String(id).padStart(10, '0'); const s = [...d].reduce((a, c, i) => a + c * (i % 2 ? 3 : 1), 0); return d + ((10 - (s % 10)) % 10); }
const ean = (d) => /^\d{13}$/.test(d) && [...d].reduce((a, c, i) => a + c * (i % 2 ? 3 : 1), 0) % 10 === 0;
/** what a sticker carries: the box's own code when it prints wide enough on a 5 cm sticker, otherwise ours (both open the product) */
export const itemCode = (it) => { const b = it.barcode || ''; return ean(b) || /^(\d{12}|\d{8}|[ -~]{3,6})$/.test(b) ? b : internalCode(it.id); };
export function latinDigits(s) {
  return String(s ?? '').replace(/[٠-٩۰-۹]/g, (c) => {
    const i = AR_DIGITS.indexOf(c);
    return String(i >= 0 ? i : FA_DIGITS.indexOf(c));
  });
}
/** Normalise a Jordanian plate: "12 - 34567" / "١٢-٣٤٥٦٧" → "12-34567" */
export function normalizePlate(p) {
  let s = latinDigits(p).toUpperCase().replace(/\s+/g, '').replace(/[–—_/\\.]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (/^\d{1,2}\d{4,5}$/.test(s) && !s.includes('-') && s.length >= 6) {
    // no dash given: assume first 2 digits are the code when 7 digits, else first 1-2
    s = s.length === 7 ? s.slice(0, 2) + '-' + s.slice(2) : s;
  }
  return s;
}
export function normalizePhone(p) {
  let s = latinDigits(p).replace(/[^\d+]/g, '');
  if (s.startsWith('00962')) s = '0' + s.slice(5);
  else if (s.startsWith('+962')) s = '0' + s.slice(4);
  else if (s.startsWith('962') && s.length === 12) s = '0' + s.slice(3);
  return s || null;
}
export const minutesBetween = (a, b) => (a && b ? Math.max(0, (new Date(b.replace(' ', 'T')) - new Date(a.replace(' ', 'T'))) / 60000) : null);
export function dateRange(q, defDays = 30) {
  const t = new Date();
  const to = q.to || `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  let from = q.from;
  if (!from) {
    const d = new Date(to + 'T12:00:00');
    d.setDate(d.getDate() - (defDays - 1));
    from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return { from, to, fromTs: from + ' 00:00:00', toTs: to + ' 23:59:59' };
}
