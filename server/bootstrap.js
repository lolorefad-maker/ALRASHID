import { migrateLinked } from './lib/linked.js';
// First-run initialisation: departments, default settings, owner account
import fs from 'node:fs';
import path from 'node:path';
import { one, run, val, all, getSetting, setSetting, DATA_DIR, parseJSON } from './core/db.js';
import { seedChart } from './lib/ledger.js';
import { hashPassword, randomToken } from './core/auth.js';

export const DEPARTMENTS = [
  { code: 'wash', name: 'المغسلة', color: '#0891B2', icon: 'droplet', sort: 1 },
  { code: 'tires', name: 'البناشر', color: '#475569', icon: 'disc', sort: 2 },
  { code: 'oil', name: 'الزيوت', color: '#D97706', icon: 'oil', sort: 3 },
  { code: 'electric', name: 'الكهرباء', color: '#2563EB', icon: 'bolt', sort: 4 },
  { code: 'accessories', name: 'الإكسسوارات', color: '#DB2777', icon: 'sparkle', sort: 5 },
];

export const DEFAULT_SETTINGS = {
  business: {
    name: 'مركز الراشد لخدمات السيارات', name_en: 'Al-Rashed Auto Center', tax_number: '', commercial_reg: '',
    phone: '', address: '', city: 'عمّان', city_code: 'JO-AM', logo_text: 'الراشد',
  },
  tax: { rate: 16, prices_include_tax: true },
  invoice: { prefix: 'RS', footer: 'شكراً لزيارتكم — مركز الراشد', next_seq: 1 },
  einvoice: {
    enabled: false, mode: 'manual', client_id: '', secret_key: '', income_source_sequence: '',
    taxpayer_type: '2', endpoint: 'https://backend.jofotara.gov.jo/core/invoices/', next_icv: 1,
  },
  ai: { enabled: true, api_key: '', provider: 'auto', tier: 'fast', model: '' },
  cameras: { dedupe_minutes: 30, auto_open_visit: true, auto_work_order: true, offline_minutes: 10, silent_minutes: 180, min_confidence: 0.6, verify_below: 0.85 },
  oil: { interval_km: 5000, interval_days: 90 },
  alerts: { discount_pct: 15, cash_diff: 5, low_stock_days: 3 },
  backup: { retain: 30, interval_hours: 24, offsite_folder: '', s3_endpoint: '', s3_region: 'auto', s3_bucket: '', s3_prefix: 'alrashed', s3_access_key: '', s3_secret_key: '', encrypt_key: '' },
  hours: { open: '08:00', close: '22:00' },
  security: { require_2fa_roles: [] },
  messaging: {
    enabled: true, provider: 'link', country_code: '962', public_url: '', wa_phone_id: '', wa_token: '', wa_lang: 'ar', wa_templates: {},
    sms_url: '', sms_token: '', sms_sender: '',
    auto: { car_ready: true, receipt: true, oil_reminder: true, appointment: true, appointment_reminder: true, subscription: true },
  },
  booking: { enabled: true, online: true, slot_minutes: 30, days_ahead: 14, capacity: { wash: 2, tires: 1, oil: 1, electric: 1, accessories: 1 }, closed_days: [5] },
  loyalty: { enabled: true, earn_per_jod: 1, point_value: 0.01, min_redeem: 100 },
  privacy: { snapshot_days: 30, event_days: 365, notice: 'هذا المكان مراقب بكاميرات لقراءة لوحات السيارات لأغراض التشغيل والفوترة. تُحذف الصور تلقائياً بعد 30 يوماً.' },
  display: { key: '' },
  kiosk: { enabled: true, window_minutes: 90, idle_seconds: 45, returning_one_tap: true },
  links: { cafe_url: '' },
  expense_categories: ['إيجار', 'كهرباء ومياه', 'رواتب', 'صيانة معدات', 'مواد تنظيف', 'تسويق وإعلان', 'نقل', 'ضيافة', 'رسوم حكومية', 'أخرى'],
  fault_types: ['بطارية', 'دينامو', 'سلف (مارش)', 'إضاءة', 'تكييف كهرباء', 'حساسات', 'فحص كمبيوتر', 'تمديدات وأسلاك', 'قفل مركزي', 'زجاج كهربائي', 'أخرى'],
};

export function bootstrap() {
  for (const d of DEPARTMENTS) {
    run('INSERT INTO departments(code,name,color,icon,sort) VALUES(?,?,?,?,?) ON CONFLICT(code) DO NOTHING', [d.code, d.name, d.color, d.icon, d.sort]);
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    const cur = getSetting(k);
    if (cur == null) setSetting(k, v);
    else if (typeof v === 'object' && !Array.isArray(v)) setSetting(k, { ...v, ...cur }); // add new keys on upgrade
  }
  if (!val('SELECT COUNT(*) FROM branches')) {
    const biz = getSetting('business');
    run(`INSERT INTO branches(id, code, name, short_name, phone, address, city, city_code, tax_number, invoice_prefix, einvoice, sort)
         VALUES(1, 'B1', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [biz.name, biz.logo_text || 'الراشد', biz.phone || '', biz.address || '', biz.city || 'عمّان', biz.city_code || 'JO-AM', biz.tax_number || '', getSetting('invoice').prefix || 'RS', JSON.stringify(DEFAULT_EINVOICE)]);
  }
  seedChart();
  migrateLinked();
  if (!val('SELECT COUNT(*) c FROM users')) {
    const pw = process.env.ADMIN_PASSWORD || randomToken(9);
    run('INSERT INTO users(username,name,password_hash,role,depts,must_change_password) VALUES(?,?,?,?,?,1)', [
      'admin', 'صاحب المشروع', hashPassword(pw), 'owner', '[]',
    ]);
    const file = path.join(DATA_DIR, 'INITIAL_ADMIN_PASSWORD.txt');
    fs.writeFileSync(file, `username: admin\npassword: ${pw}\n(غيّر كلمة المرور بعد أول دخول ثم احذف هذا الملف)\n`);
    console.log(`\n  ▸ تم إنشاء حساب المالك: admin  —  كلمة المرور محفوظة في ${file}\n`);
  }
}

export const DEFAULT_EINVOICE = { enabled: false, mode: 'manual', client_id: '', secret_key: '', income_source_sequence: '', taxpayer_type: '2', endpoint: 'https://backend.jofotara.gov.jo/core/invoices/', next_icv: 1 };

/** per-branch invoice numbering: <PREFIX>-<YEAR>-<SEQ> */
export function nextInvoiceNumber(branchId) {
  const b = one('SELECT * FROM branches WHERE id = ?', [branchId]);
  const year = new Date().getFullYear();
  let s = Number(b.next_seq || 1);
  const fmt = (n) => `${b.invoice_prefix}-${year}-${String(n).padStart(6, '0')}`;
  while (one('SELECT id FROM invoices WHERE number = ?', [fmt(s)])) s++;
  run('UPDATE branches SET next_seq = ? WHERE id = ?', [s + 1, branchId]);
  return fmt(s);
}
export function branchEinvoice(branchId) {
  const b = one('SELECT einvoice FROM branches WHERE id = ?', [branchId]);
  return { ...DEFAULT_EINVOICE, ...parseJSON(b?.einvoice, {}) };
}
export function setBranchEinvoice(branchId, cfg) {
  run('UPDATE branches SET einvoice = ? WHERE id = ?', [JSON.stringify(cfg), branchId]);
}
