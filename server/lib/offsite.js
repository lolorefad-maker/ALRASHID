// Off-site copies of every backup: encrypted (AES-256-GCM) then copied to a synced folder (Google Drive / OneDrive / NAS)
// and/or uploaded to any S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3, Wasabi) with AWS Signature V4.
// A copy that never leaves the machine is not a backup: if the disk dies, the data and the backups die together.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSetting, setSetting, nowLocal } from '../core/db.js';

import { encryptBuffer } from './backup-crypto.js';
export { encryptBuffer, decryptBuffer } from './backup-crypto.js';

// ---- S3 (SigV4) ----
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function s3Request(cfg, method, key, body = Buffer.alloc(0), query = '') {
  const u = new URL(cfg.s3_endpoint.replace(/\/+$/, ''));
  const region = cfg.s3_region || 'auto';
  const pathName = `${u.pathname.replace(/\/$/, '')}/${cfg.s3_bucket}/${key.split('/').map(enc).join('/')}`.replace(/^\/?/, '/');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = sha(body);
  const headers = { host: u.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const signed = Object.keys(headers).sort();
  const canonQuery = query ? query.split('&').map((p) => p.split('=').map((x) => enc(decodeURIComponent(x || ''))).join('=')).sort().join('&') : '';
  const canonical = [method, pathName, canonQuery, signed.map((h) => `${h}:${headers[h]}\n`).join(''), signed.join(';'), payloadHash].join('\n');
  const scope = `${date}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const kSign = ['s3', 'aws4_request'].reduce((k, s) => hmac(k, s), hmac(hmac('AWS4' + cfg.s3_secret_key, date), region));
  const sig = crypto.createHmac('sha256', kSign).update(toSign).digest('hex');
  return fetch(`${u.protocol}//${u.host}${pathName}${query ? '?' + query : ''}`, {
    method, body: method === 'PUT' ? body : undefined,
    headers: { ...headers, Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.s3_access_key}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}` },
    signal: AbortSignal.timeout(120000),
  });
}

export const offsiteConfigured = (cfg = getSetting('backup') || {}) => !!(cfg.offsite_folder || (cfg.s3_endpoint && cfg.s3_bucket && cfg.s3_access_key && cfg.s3_secret_key));

function prefixKey(cfg, name) { return `${(cfg.s3_prefix || 'alrashed').replace(/^\/+|\/+$/g, '')}/${name}`; }

/** copy one local backup off-site; returns what happened per target and records the status for the dashboard */
export async function pushOffsite(file, cfg = getSetting('backup') || {}) {
  if (!offsiteConfigured(cfg)) return { skipped: true };
  const name = path.basename(file) + (cfg.encrypt_key ? '.enc' : '');
  const data = cfg.encrypt_key ? encryptBuffer(fs.readFileSync(file), cfg.encrypt_key) : fs.readFileSync(file);
  const out = { name, at: nowLocal(), size: data.length, encrypted: !!cfg.encrypt_key, targets: {} };
  if (cfg.offsite_folder) {
    try {
      fs.mkdirSync(cfg.offsite_folder, { recursive: true });
      const dest = path.join(cfg.offsite_folder, name);
      fs.writeFileSync(dest + '.part', data);
      fs.renameSync(dest + '.part', dest); // a half-written file never looks like a good backup
      pruneFolder(cfg);
      out.targets.folder = { ok: true };
    } catch (e) { out.targets.folder = { ok: false, error: e.message }; }
  }
  if (cfg.s3_endpoint && cfg.s3_bucket) {
    try {
      const r = await s3Request(cfg, 'PUT', prefixKey(cfg, name), data);
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
      out.targets.s3 = { ok: true };
    } catch (e) { out.targets.s3 = { ok: false, error: e.message }; }
  }
  out.ok = Object.values(out.targets).every((t) => t.ok);
  const st = getSetting('backup_status') || {};
  setSetting('backup_status', { ...st, last: out, last_ok_at: out.ok ? out.at : st.last_ok_at || null });
  return out;
}

function pruneFolder(cfg) {
  const keep = Math.max(3, Number(cfg.retain || 30));
  const files = fs.readdirSync(cfg.offsite_folder).filter((f) => /^alrashed-.*-auto\.db(\.enc)?$/.test(f)).sort().reverse();
  for (const f of files.slice(keep)) fs.unlinkSync(path.join(cfg.offsite_folder, f));
}

/** health for the owner: is the last off-site copy recent? */
export function offsiteHealth() {
  const cfg = getSetting('backup') || {};
  const st = getSetting('backup_status') || {};
  const configured = offsiteConfigured(cfg);
  const lastOk = st.last_ok_at ? new Date(st.last_ok_at.replace(' ', 'T')) : null;
  const hours = lastOk ? (Date.now() - lastOk) / 36e5 : null;
  const limit = Math.max(1, Number(cfg.interval_hours || 24)) * 2 + 1;
  return {
    configured, encrypted: !!cfg.encrypt_key, last: st.last || null, last_ok_at: st.last_ok_at || null, demo: process.env.DEMO_MODE === '1',
    healthy: configured && hours != null && hours <= limit,
    warning: !configured ? 'النسخ الاحتياطي موجود على نفس الجهاز فقط — إذا تعطل القرص تضيع البيانات والنسخ معاً'
      : hours == null ? 'لم تنجح أي نسخة خارجية بعد'
      : hours > limit ? `آخر نسخة خارجية ناجحة قبل ${Math.round(hours)} ساعة` : null,
  };
}
