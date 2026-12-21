// Al-Rashed OS — database layer (built-in node:sqlite, zero native deps)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'alrashed.db');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, short_name TEXT, phone TEXT, address TEXT,
  city TEXT DEFAULT 'عمّان', city_code TEXT DEFAULT 'JO-AM', tax_number TEXT, commercial_reg TEXT,
  invoice_prefix TEXT NOT NULL, next_seq INTEGER DEFAULT 1, depts TEXT DEFAULT '["wash","tires","oil","electric","accessories"]',
  einvoice TEXT DEFAULT '{}', color TEXT DEFAULT '#C9A227', active INTEGER DEFAULT 1, sort INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS departments (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, icon TEXT, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), name TEXT NOT NULL, phone TEXT, dept TEXT, position TEXT,
  base_salary REAL DEFAULT 0, hourly_cost REAL DEFAULT 0, hire_date TEXT, national_id TEXT,
  active INTEGER DEFAULT 1, notes TEXT, created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL, depts TEXT DEFAULT '[]', branches TEXT DEFAULT '[]', employee_id INTEGER REFERENCES employees(id),
  active INTEGER DEFAULT 1, must_change_password INTEGER DEFAULT 0, last_login_at TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now','localtime')), expires_at TEXT NOT NULL, ip TEXT, ua TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), name TEXT NOT NULL, phone TEXT, type TEXT DEFAULT 'individual',
  tax_number TEXT, national_id TEXT, city TEXT, credit_limit REAL DEFAULT 0, notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_customers_phone ON customers(branch_id, phone);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), plate TEXT NOT NULL, customer_id INTEGER REFERENCES customers(id),
  make TEXT, model TEXT, year INTEGER, color TEXT, size_class TEXT DEFAULT 'sedan', odometer INTEGER,
  notes TEXT, created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(branch_id, plate)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, contact TEXT, depts TEXT DEFAULT '[]', notes TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), dept TEXT NOT NULL REFERENCES departments(code), name TEXT NOT NULL,
  size_class TEXT, price REAL NOT NULL DEFAULT 0, est_minutes INTEGER DEFAULT 0,
  labor_cost REAL DEFAULT 0, active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), sku TEXT, name TEXT NOT NULL, barcode TEXT, dept TEXT NOT NULL REFERENCES departments(code),
  category TEXT NOT NULL, unit TEXT DEFAULT 'قطعة', cost REAL DEFAULT 0, price REAL DEFAULT 0,
  qty REAL DEFAULT 0, reorder_level REAL DEFAULT 0, attrs TEXT DEFAULT '{}', warranty_months INTEGER DEFAULT 0,
  supplier_id INTEGER REFERENCES suppliers(id), active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(branch_id, sku)
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), type TEXT NOT NULL,
  qty REAL NOT NULL, unit_cost REAL DEFAULT 0, ref_type TEXT, ref_id INTEGER, user_id INTEGER, note TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_moves_item ON stock_moves(item_id, created_at);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), supplier_id INTEGER REFERENCES suppliers(id), status TEXT DEFAULT 'draft',
  total REAL DEFAULT 0, note TEXT, source TEXT DEFAULT 'manual', created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now','localtime')), approved_by INTEGER, approved_at TEXT, received_at TEXT
);
CREATE TABLE IF NOT EXISTS purchase_lines (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL, unit_cost REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), plate TEXT NOT NULL, vehicle_id INTEGER REFERENCES vehicles(id),
  customer_id INTEGER REFERENCES customers(id), entered_at TEXT NOT NULL, exited_at TEXT,
  source TEXT DEFAULT 'manual', camera_event_id INTEGER, status TEXT DEFAULT 'open', odometer INTEGER,
  notes TEXT, created_by INTEGER
);
CREATE INDEX IF NOT EXISTS ix_visits_date ON visits(entered_at);
CREATE INDEX IF NOT EXISTS ix_visits_plate ON visits(plate);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), number TEXT UNIQUE, visit_id INTEGER REFERENCES visits(id),
  customer_id INTEGER REFERENCES customers(id), vehicle_id INTEGER REFERENCES vehicles(id),
  status TEXT DEFAULT 'draft', payment_method TEXT DEFAULT 'cash',
  subtotal REAL DEFAULT 0, discount REAL DEFAULT 0, tax REAL DEFAULT 0, total REAL DEFAULT 0,
  cost_total REAL DEFAULT 0, paid REAL DEFAULT 0, issued_at TEXT, created_by INTEGER, issued_by INTEGER,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  void_reason TEXT, voided_by INTEGER, voided_at TEXT,
  einv_status TEXT, einv_uuid TEXT, einv_icv INTEGER, einv_qr TEXT, einv_response TEXT, einv_submitted_at TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS ix_invoices_issued ON invoices(issued_at);
CREATE INDEX IF NOT EXISTS ix_invoices_vehicle ON invoices(vehicle_id);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  group_id TEXT, dept TEXT NOT NULL, kind TEXT NOT NULL, service_id INTEGER REFERENCES services(id),
  item_id INTEGER REFERENCES items(id), description TEXT NOT NULL, qty REAL DEFAULT 1,
  unit_price REAL DEFAULT 0, unit_cost REAL DEFAULT 0, discount REAL DEFAULT 0,
  line_total REAL DEFAULT 0, cost_total REAL DEFAULT 0, worker_id INTEGER REFERENCES employees(id),
  started_at TEXT, finished_at TEXT, duration_min REAL, meta TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_lines_invoice ON invoice_lines(invoice_id);

CREATE TABLE IF NOT EXISTS line_consumables (
  id INTEGER PRIMARY KEY, line_id INTEGER NOT NULL REFERENCES invoice_lines(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL, unit_cost REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), kind TEXT DEFAULT 'collection', invoice_id INTEGER REFERENCES invoices(id), customer_id INTEGER REFERENCES customers(id),
  amount REAL NOT NULL, method TEXT DEFAULT 'cash', received_at TEXT DEFAULT (datetime('now','localtime')),
  user_id INTEGER, note TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), dept TEXT, category TEXT NOT NULL, amount REAL NOT NULL, method TEXT DEFAULT 'cash',
  date TEXT NOT NULL, description TEXT, user_id INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), date TEXT NOT NULL,
  check_in TEXT, check_out TEXT, status TEXT DEFAULT 'present', notes TEXT, source TEXT DEFAULT 'manual',
  UNIQUE(employee_id, date)
);

CREATE TABLE IF NOT EXISTS payroll (
  id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), month TEXT NOT NULL,
  base REAL DEFAULT 0, bonus REAL DEFAULT 0, overtime REAL DEFAULT 0, deductions REAL DEFAULT 0,
  advances REAL DEFAULT 0, net REAL DEFAULT 0, status TEXT DEFAULT 'draft', paid_at TEXT, notes TEXT,
  UNIQUE(employee_id, month)
);

CREATE TABLE IF NOT EXISTS cash_closings (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), date TEXT NOT NULL, dept TEXT, expected_cash REAL, counted_cash REAL,
  difference REAL, note TEXT, status TEXT DEFAULT 'open', user_id INTEGER, reviewed_by INTEGER,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, branch_id INTEGER, at TEXT DEFAULT (datetime('now','localtime')), user_id INTEGER, user_name TEXT,
  action TEXT NOT NULL, entity TEXT, entity_id TEXT, summary TEXT, before TEXT, after TEXT, reason TEXT, ip TEXT
);
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log(at);

CREATE TABLE IF NOT EXISTS camera_devices (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), name TEXT NOT NULL, location TEXT, direction TEXT DEFAULT 'in',
  key_hash TEXT, key_prefix TEXT, active INTEGER DEFAULT 1, last_seen_at TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS camera_events (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), device_id INTEGER REFERENCES camera_devices(id), at TEXT NOT NULL, plate TEXT,
  direction TEXT DEFAULT 'in', confidence REAL, image_url TEXT, visit_id INTEGER, engine TEXT, truth_plate TEXT, vehicle TEXT,
  review_status TEXT DEFAULT 'auto', review_reason TEXT, reviewed_by INTEGER, reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_cam_at ON camera_events(at);

CREATE TABLE IF NOT EXISTS ai_decisions (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), date TEXT NOT NULL, agent TEXT NOT NULL, title TEXT NOT NULL, detail TEXT,
  impact TEXT, status TEXT DEFAULT 'proposed', decided_by INTEGER, decided_at TEXT, payload TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS invoice_amendments (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, invoice_id INTEGER NOT NULL REFERENCES invoices(id), reason TEXT NOT NULL,
  total_before REAL, total_after REAL, tax_delta REAL, rev_delta TEXT, cost_delta TEXT, base_posted INTEGER DEFAULT 1,
  lines TEXT, user_id INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_amend_inv ON invoice_amendments(invoice_id);

CREATE TABLE IF NOT EXISTS ai_insights (
  id INTEGER PRIMARY KEY, branch_id INTEGER, date TEXT, agent TEXT, content TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_ai_ins ON ai_insights(date, agent, branch_id);

CREATE TABLE IF NOT EXISTS ai_chats (
  id INTEGER PRIMARY KEY, user_id INTEGER, agent TEXT, role TEXT, content TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL, prefix TEXT NOT NULL,
  scopes TEXT DEFAULT '["read"]', branches TEXT DEFAULT '[]', created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime')),
  last_used_at TEXT, revoked INTEGER DEFAULT 0
);

-- ---------- sales reported by linked external systems (e.g. the separate café system) ----------
-- systems built by the system-builder agent (each is its own process, data folder and port; linked through linked_systems)
CREATE TABLE IF NOT EXISTS built_systems (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, engine TEXT NOT NULL, template TEXT, port INTEGER NOT NULL, dir TEXT NOT NULL,
  pid INTEGER, status TEXT DEFAULT 'stopped', blueprint TEXT, linked_id INTEGER, owner_username TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS linked_systems (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, kind TEXT DEFAULT 'other', url TEXT DEFAULT '',
  branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), api_key_id INTEGER, account_code TEXT, color TEXT, active INTEGER DEFAULT 1,
  health TEXT, checked_at TEXT, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS external_sales (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), system TEXT NOT NULL, ref TEXT NOT NULL, date TEXT NOT NULL,
  orders INTEGER DEFAULT 0, gross REAL DEFAULT 0, tax REAL DEFAULT 0, discount REAL DEFAULT 0, cost REAL DEFAULT 0,
  cash REAL DEFAULT 0, card REAL DEFAULT 0, cliq REAL DEFAULT 0, payload TEXT, received_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(system, ref)
);

-- ---------- general ledger (double entry) ----------
CREATE TABLE IF NOT EXISTS sso_codes (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, dept TEXT, system_key TEXT UNIQUE,
  external_code TEXT, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), date TEXT NOT NULL,
  ref_type TEXT NOT NULL, ref_id INTEGER NOT NULL, memo TEXT, total REAL DEFAULT 0,
  sync_status TEXT DEFAULT 'pending', sync_ref TEXT, sync_error TEXT, synced_at TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')), UNIQUE(ref_type, ref_id)
);
CREATE INDEX IF NOT EXISTS ix_je_date ON journal_entries(branch_id, date);
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL REFERENCES accounts(code), debit REAL DEFAULT 0, credit REAL DEFAULT 0, dept TEXT, label TEXT
);
CREATE INDEX IF NOT EXISTS ix_jl_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS ix_jl_acc ON journal_lines(account_code);
CREATE INDEX IF NOT EXISTS ix_lc_line ON line_consumables(line_id);
CREATE INDEX IF NOT EXISTS ix_pay_inv ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS ix_pay_branch ON payments(branch_id, received_at);
CREATE INDEX IF NOT EXISTS ix_inv_branch ON invoices(branch_id, status, issued_at);
CREATE INDEX IF NOT EXISTS ix_visits_branch ON visits(branch_id, entered_at);
CREATE INDEX IF NOT EXISTS ix_items_branch ON items(branch_id, barcode);
CREATE INDEX IF NOT EXISTS ix_cam_branch ON camera_events(branch_id, at);
`;
const legacy = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='invoices'").get()
  && !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='branches'").get();
if (legacy) {
  console.error('  ✗ قاعدة البيانات من نسخة قديمة (بدون فروع). شغّل: npm run seed:demo  أو احذف data/alrashed.db');
  process.exit(1);
}
db.exec(SCHEMA);
// light migrations for databases created by earlier versions
db.exec(`CREATE TABLE IF NOT EXISTS station_stays (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL DEFAULT 1 REFERENCES branches(id), dept TEXT NOT NULL, plate TEXT NOT NULL, visit_id INTEGER REFERENCES visits(id),
  device_id INTEGER, entered_at TEXT NOT NULL, exited_at TEXT, minutes REAL, exit_source TEXT, in_event_id INTEGER, out_event_id INTEGER
);
CREATE INDEX IF NOT EXISTS ix_stays_day ON station_stays(branch_id, dept, entered_at);
CREATE INDEX IF NOT EXISTS ix_stays_visit ON station_stays(visit_id);`);
db.exec(`
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, secret_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL, used_at TEXT, tries INTEGER DEFAULT 0, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, branch_id INTEGER, customer_id INTEGER, phone TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT DEFAULT 'queued', provider TEXT, error TEXT, attempts INTEGER DEFAULT 0, ref_type TEXT, ref_id INTEGER,
  created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime')), sent_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_msg_status ON messages(status, created_at);
CREATE INDEX IF NOT EXISTS ix_msg_ref ON messages(kind, ref_type, ref_id);
CREATE TABLE IF NOT EXISTS invoice_returns (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), invoice_id INTEGER NOT NULL REFERENCES invoices(id), line_id INTEGER NOT NULL,
  item_id INTEGER, dept TEXT NOT NULL, qty REAL NOT NULL, amount REAL NOT NULL, tax REAL DEFAULT 0, cost REAL DEFAULT 0, method TEXT DEFAULT 'cash',
  reason TEXT, user_id INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_ret_inv ON invoice_returns(invoice_id);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), customer_id INTEGER, name TEXT NOT NULL, phone TEXT NOT NULL, plate TEXT,
  dept TEXT NOT NULL, service_id INTEGER, start_at TEXT NOT NULL, minutes INTEGER NOT NULL DEFAULT 30, status TEXT DEFAULT 'booked',
  source TEXT DEFAULT 'staff', notes TEXT, visit_id INTEGER, token TEXT, reminded_at TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_appt_day ON appointments(branch_id, start_at);
CREATE TABLE IF NOT EXISTS sub_plans (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), name TEXT NOT NULL, price REAL NOT NULL, days INTEGER NOT NULL DEFAULT 30,
  washes INTEGER, dept TEXT NOT NULL DEFAULT 'wash', active INTEGER DEFAULT 1, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), plan_id INTEGER NOT NULL REFERENCES sub_plans(id), customer_id INTEGER REFERENCES customers(id),
  plate TEXT NOT NULL, dept TEXT NOT NULL DEFAULT 'wash', start_date TEXT NOT NULL, end_date TEXT NOT NULL, washes_total INTEGER, washes_used INTEGER DEFAULT 0,
  status TEXT DEFAULT 'active', invoice_id INTEGER, notified_at TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_sub_plate ON subscriptions(branch_id, plate, status);
CREATE TABLE IF NOT EXISTS sub_uses (
  id INTEGER PRIMARY KEY, subscription_id INTEGER NOT NULL REFERENCES subscriptions(id), invoice_id INTEGER NOT NULL, line_id INTEGER NOT NULL UNIQUE,
  amount REAL DEFAULT 0, used_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS loyalty_moves (
  id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL, customer_id INTEGER NOT NULL REFERENCES customers(id), points INTEGER NOT NULL, kind TEXT NOT NULL,
  invoice_id INTEGER, note TEXT, created_by INTEGER, created_at TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_loyal_cust ON loyalty_moves(customer_id);
CREATE TABLE IF NOT EXISTS offline_ops (op_id TEXT PRIMARY KEY, user_id INTEGER, kind TEXT, result TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));
`);
for (const [t, c, def] of [['purchases', 'supplier_ref', 'TEXT'], ['purchases', 'tax', 'REAL'], ['purchases', 'paid_method', 'TEXT'], ['invoices', 'replaces_id', 'INTEGER'], ['users', 'extra_perms', "TEXT DEFAULT '[]'"], ['camera_devices', 'zone', "TEXT DEFAULT 'gate'"], ['camera_events', 'zone', "TEXT DEFAULT 'gate'"], ['camera_events', 'read_plate', 'TEXT'], ['external_sales', 'credit', 'REAL DEFAULT 0'], ['external_sales', 'collected', 'REAL DEFAULT 0'], ['users', 'phone', 'TEXT'], ['users', 'totp_secret', 'TEXT'], ['users', 'totp_enabled', 'INTEGER DEFAULT 0'], ['users', 'totp_last_step', 'INTEGER DEFAULT 0'], ['users', 'recovery_codes', 'TEXT'], ['customers', 'no_messages', 'INTEGER DEFAULT 0'], ['invoices', 'public_token', 'TEXT'], ['invoices', 'points_discount', 'REAL DEFAULT 0'], ['invoices', 'points_used', 'INTEGER DEFAULT 0'], ['invoices', 'offline_ref', 'TEXT'], ['visits', 'offline_ref', 'TEXT'], ['services', 'image', 'TEXT'], ['items', 'image', 'TEXT']]) {
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
}

// ---------- helpers ----------
const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
function cleanParams(params) {
  if (params == null) return [];
  if (Array.isArray(params)) return params.map(clean);
  if (typeof params === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(params)) o[k] = clean(v);
    return [o];
  }
  return [clean(params)];
}
const stmtCache = new Map();
function prep(sql) {
  let s = stmtCache.get(sql);
  if (!s) { s = db.prepare(sql); stmtCache.set(sql, s); }
  return s;
}
const plain = (row) => (row ? { ...row } : row);
export const all = (sql, params) => prep(sql).all(...cleanParams(params)).map(plain);
export const one = (sql, params) => plain(prep(sql).get(...cleanParams(params)));
export const run = (sql, params) => {
  const r = prep(sql).run(...cleanParams(params));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};
export const val = (sql, params) => {
  const r = one(sql, params);
  return r ? Object.values(r)[0] : null;
};

let txDepth = 0;
export function tx(fn) {
  if (txDepth > 0) { // nested: a savepoint, so a failed inner step unwinds completely even when the caller catches the error
    const sp = `sp${txDepth}`; txDepth++;
    db.exec(`SAVEPOINT ${sp}`);
    try { const out = fn(); db.exec(`RELEASE ${sp}`); return out; }
    catch (e) { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); throw e; }
    finally { txDepth--; }
  }
  txDepth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    txDepth--;
  }
}

/** Insert a row from an object, only allowed columns */
export function insert(table, obj, allowed) {
  const keys = Object.keys(obj).filter((k) => (!allowed || allowed.includes(k)) && obj[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((k) => ':' + k).join(',')})`;
  const params = {};
  keys.forEach((k) => (params[k] = obj[k]));
  return run(sql, params).id;
}
export function update(table, id, obj, allowed) {
  const keys = Object.keys(obj).filter((k) => (!allowed || allowed.includes(k)) && obj[k] !== undefined && k !== 'id');
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = :${k}`).join(', ')} WHERE id = :__id`;
  const params = { __id: id };
  keys.forEach((k) => (params[k] = obj[k]));
  return run(sql, params).changes;
}

// ---------- settings ----------
export function getSetting(key, def = null) {
  const r = one('SELECT value FROM settings WHERE key = ?', [key]);
  if (!r) return def;
  try { return JSON.parse(r.value); } catch { return r.value; }
}
export function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(value)]);
}
export function allSettings() {
  const o = {};
  for (const r of all('SELECT key, value FROM settings')) {
    try { o[r.key] = JSON.parse(r.value); } catch { o[r.key] = r.value; }
  }
  return o;
}

export const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
export const parseJSON = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// local-time helpers (business runs on Jordan time; server TZ should be Asia/Amman)
const pad = (n) => String(n).padStart(2, '0');
export function nowLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function today(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr.slice(0, 10) + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return today(d);
}
