// Small, dependency-free statistics used by the agents: robust centre/spread (median, MAD), robust z-scores,
// recency-weighted means and exponential smoothing. Robust statistics matter here because one holiday, one outage
// or one big fleet invoice must not distort a forecast or trigger a false alarm.
export const sum = (a) => a.reduce((s, x) => s + x, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
export function quantile(a, q) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p);
  return s[lo] + (s[hi] - s[lo]) * (p - lo);
}
export const median = (a) => quantile(a, 0.5);
/** median absolute deviation scaled to be comparable with a standard deviation */
export function mad(a) { const m = median(a); return 1.4826 * median(a.map((x) => Math.abs(x - m))); }
export function std(a) { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1)); }
/** robust z-score of x against a sample (falls back to a relative scale when the sample has no spread) */
export function robustZ(x, sample) {
  if (!sample.length) return 0;
  const m = median(sample), s = mad(sample) || std(sample) || Math.abs(m) * 0.1 || 1;
  return (x - m) / s;
}
/** weighted mean with geometric decay: values[0] is the most recent */
export function decayMean(values, decay = 0.75) {
  let w = 1, sw = 0, s = 0;
  for (const v of values) { s += v * w; sw += w; w *= decay; }
  return sw ? s / sw : 0;
}
/** exponentially weighted mean/std of a chronological series (oldest → newest) with a half-life in samples */
export function ewm(series, halfLife = 7) {
  const a = 1 - Math.pow(0.5, 1 / halfLife);
  let m = series.length ? series[0] : 0, v = 0;
  for (let i = 1; i < series.length; i++) { const d = series[i] - m; m += a * d; v = (1 - a) * (v + a * d * d); }
  return { mean: m, std: Math.sqrt(v) };
}
/** drop outliers by robust z (keeps everything when the sample is too small to judge) */
export function trimOutliers(values, z = 3.5, minKeep = 4) {
  if (values.length < minKeep) return values;
  const kept = values.filter((v) => Math.abs(robustZ(v, values)) <= z);
  return kept.length >= Math.min(minKeep, values.length) ? kept : values;
}
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
