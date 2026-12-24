// Base SQLite (module node:sqlite intégré à Node 22, aucune dépendance native).
// Un seul fichier : $DATA_DIR/timesheet.db. Les reçus sont dans $DATA_DIR/recus/.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scheduleBackups } from './backup.ts';

export const DATA_DIR = resolve(process.env.DATA_DIR ?? './data');
export const RECEIPTS_DIR = join(DATA_DIR, 'recus');

// Chaque migration s'exécute une seule fois, dans l'ordre. Ne jamais modifier une migration publiée : en ajouter une.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE tax_profiles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    taxes TEXT NOT NULL -- JSON : [{code, labelFr, labelEn, rate}]
  );

  CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    attention TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    terms_days INTEGER NOT NULL DEFAULT 30,
    tax_profile_id INTEGER NOT NULL REFERENCES tax_profiles(id),
    archived INTEGER NOT NULL DEFAULT 0,
    harvest_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    name TEXT NOT NULL,
    role_title TEXT NOT NULL DEFAULT '',
    hourly_rate_cents INTEGER NOT NULL DEFAULT 0,
    invoice_label TEXT NOT NULL DEFAULT '', -- gabarit de ligne, ex. « Retainer Plan - {month} {year} »
    archived INTEGER NOT NULL DEFAULT 0,
    harvest_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX projects_client ON projects(client_id);

  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'void')),
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    issuer TEXT NOT NULL,   -- JSON figé : émetteur au moment de la facture
    bill_to TEXT NOT NULL,  -- JSON figé : client au moment de la facture
    taxes TEXT NOT NULL,    -- JSON figé : [{code, labelFr, labelEn, rate, number, amountCents}]
    subtotal_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    paid_date TEXT,
    harvest_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE invoice_lines (
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('service', 'expense')),
    description TEXT NOT NULL,
    minutes INTEGER NOT NULL DEFAULT 0,
    unit_price_cents INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    taxable INTEGER NOT NULL DEFAULT 1,
    project_id INTEGER REFERENCES projects(id)
  );

  CREATE TABLE time_entries (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    date TEXT NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes > 0),
    notes TEXT NOT NULL DEFAULT '',
    billable INTEGER NOT NULL DEFAULT 1,
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    harvest_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX time_entries_date ON time_entries(date);
  CREATE INDEX time_entries_project ON time_entries(project_id, date);

  CREATE TABLE expenses (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    date TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('transport', 'hebergement', 'restauration', 'autres')),
    description TEXT NOT NULL DEFAULT '',
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    tax_paid_cents INTEGER NOT NULL DEFAULT 0,
    billable INTEGER NOT NULL DEFAULT 1,
    taxable INTEGER NOT NULL DEFAULT 1,
    receipt_file TEXT,
    receipt_name TEXT,
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    harvest_id INTEGER UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX expenses_date ON expenses(date);

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    totp_secret TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX login_failures_ip ON login_failures(ip, at);

  INSERT INTO tax_profiles (id, name, taxes) VALUES
    (1, 'Québec', '[{"code":"TPS","labelFr":"TPS","labelEn":"GST","rate":5000},{"code":"TVQ","labelFr":"TVQ","labelEn":"QST","rate":9975}]'),
    (2, 'Ontario', '[{"code":"TVH","labelFr":"TVH","labelEn":"HST","rate":13000}]'),
    (3, 'Nouvelle-Écosse', '[{"code":"TVH","labelFr":"TVH","labelEn":"HST","rate":14000}]'),
    (4, 'Nouveau-Brunswick, T.-N.-L., Î.-P.-É.', '[{"code":"TVH","labelFr":"TVH","labelEn":"HST","rate":15000}]'),
    (5, 'Autres provinces et territoires (TPS seulement)', '[{"code":"TPS","labelFr":"TPS","labelEn":"GST","rate":5000}]'),
    (6, 'Hors Canada (aucune taxe)', '[]');

  INSERT INTO settings (key, value) VALUES
    ('company', '{"name":"TechnoRousseau Inc.","address":"364 rue Richelieu\\nBeloeil (Québec)\\nJ3G 4P3","neq":"1167872515","email":""}'),
    ('tax_numbers', '{"TPS":"831199682 RT0001","TVQ":"1218480914 TQ0001","TVH":"831199682 RT0001"}'),
    ('invoice', '{"floor":{"2026":29},"subject":"Facture TechnoRousseau Inc.","notes":"Veuillez rédiger tous les chèques à l''ordre de TechnoRousseau Inc.\\nTotal dû dans un délai de 30 jours. Comptes en souffrance soumis à des frais de service de 3 % par mois."}');
  `,
  // 2 : temps et dépenses déjà facturés hors de l'app (historique Harvest).
  `
  ALTER TABLE time_entries ADD COLUMN billed_externally INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE expenses ADD COLUMN billed_externally INTEGER NOT NULL DEFAULT 0;
  `,
  // 3 : notes de projet, infos complémentaires de facture (par défaut sur le projet, figées sur la facture).
  `
  ALTER TABLE projects ADD COLUMN notes TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN invoice_info TEXT NOT NULL DEFAULT '';
  ALTER TABLE invoices ADD COLUMN extra_info TEXT NOT NULL DEFAULT '';
  `,
  // 4 : factures libres (retainer, forfait) : lignes saisies à la main, sans partir de la feuille de temps.
  `
  ALTER TABLE invoices ADD COLUMN free INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE invoice_lines ADD COLUMN flat INTEGER NOT NULL DEFAULT 0; -- 1 : montant forfaitaire (quantité 1, aucune heure)
  `,
];

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(RECEIPTS_DIR, { recursive: true });
  db = openDb(join(DATA_DIR, 'timesheet.db'));
  scheduleBackups(db, DATA_DIR);
  return db;
}

export function openDb(path: string): DatabaseSync {
  const d = new DatabaseSync(path);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(d);
  return d;
}

function migrate(d: DatabaseSync) {
  const version = (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    d.exec('BEGIN');
    try {
      d.exec(MIGRATIONS[v]);
      d.exec(`PRAGMA user_version = ${v + 1}`);
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  }
}

export function tx<T>(fn: () => T): T {
  const d = getDb();
  d.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}
