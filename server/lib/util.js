// Shared small helpers
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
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
