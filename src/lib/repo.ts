// Accès aux données. Toutes les requêtes SQL de l'application sont ici.
import { getDb, tx } from './db.ts';
import { computeTotals, serviceLine, expenseLine, nextInvoiceNumber, renderLabel, relabelMonth, dueDate, type InvoiceLine, type TaxDef, type TaxLine } from './invoice.ts';

const db = () => getDb();
type Row = Record<string, unknown>;

// ---------- Réglages ----------

export interface Company {
  name: string;
  address: string;
  neq: string;
  email: string;
}
export interface InvoiceSettings {
  floor: Record<string, number>; // dernier numéro Harvest par année, ex. {"2026": 29}
  subject: string;
  notes: string;
}

export function getSetting<T>(key: string): T {
  const row = db().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return (row ? JSON.parse(row.value) : {}) as T;
}

export function setSetting(key: string, value: unknown) {
  db().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

// ---------- Profils de taxes ----------

export interface TaxProfile {
  id: number;
  name: string;
  taxes: TaxDef[];
}

export function listTaxProfiles(): TaxProfile[] {
  return (db().prepare('SELECT * FROM tax_profiles ORDER BY id').all() as Row[]).map((r) => ({
    id: r.id as number,
    name: r.name as string,
    taxes: JSON.parse(r.taxes as string),
  }));
}

export function getTaxProfile(id: number): TaxProfile | undefined {
  return listTaxProfiles().find((p) => p.id === id);
}

export function saveTaxProfileRates(id: number, rates: Record<string, number>) {
  const p = getTaxProfile(id);
  if (!p) return;
  const taxes = p.taxes.map((t) => ({ ...t, rate: rates[t.code] ?? t.rate }));
  db().prepare('UPDATE tax_profiles SET taxes = ? WHERE id = ?').run(JSON.stringify(taxes), id);
}

// ---------- Clients ----------

export interface Client {
  id: number;
  name: string;
  address: string;
  phone: string;
  attention: string;
  email: string;
  terms_days: number;
  tax_profile_id: number;
  archived: number;
}

export function listClients(includeArchived = false): Client[] {
  return db()
    .prepare(`SELECT * FROM clients ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY archived, name COLLATE NOCASE`)
    .all() as unknown as Client[];
}

export function getClient(id: number): Client | undefined {
  return db().prepare('SELECT * FROM clients WHERE id = ?').get(id) as unknown as Client | undefined;
}

export function saveClient(c: Omit<Client, 'id'> & { id?: number }): number {
  const args = [c.name, c.address, c.phone, c.attention, c.email, c.terms_days, c.tax_profile_id, c.archived];
  if (c.id) {
    db().prepare('UPDATE clients SET name=?, address=?, phone=?, attention=?, email=?, terms_days=?, tax_profile_id=?, archived=? WHERE id=?').run(...args, c.id);
    return c.id;
  }
  const r = db().prepare('INSERT INTO clients (name, address, phone, attention, email, terms_days, tax_profile_id, archived) VALUES (?,?,?,?,?,?,?,?)').run(...args);
  return Number(r.lastInsertRowid);
}

// ---------- Projets ----------

export interface Project {
  id: number;
  client_id: number;
  name: string;
  role_title: string;
  hourly_rate_cents: number;
  invoice_label: string;
  notes?: string; // infos internes (bon de commande, contacts, contrat…)
  invoice_info?: string; // infos complémentaires reprises sous le sujet des nouvelles factures
  archived: number;
  client_name?: string;
}

export function listProjects(opts: { clientId?: number; includeArchived?: boolean } = {}): Project[] {
  const where: string[] = [];
  const args: (number | string)[] = [];
  if (opts.clientId) {
    where.push('p.client_id = ?');
    args.push(opts.clientId);
  }
  if (!opts.includeArchived) where.push('p.archived = 0 AND c.archived = 0');
  return db()
    .prepare(
      `SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.archived, c.name COLLATE NOCASE, p.name COLLATE NOCASE`,
    )
    .all(...args) as unknown as Project[];
}

export function getProject(id: number): Project | undefined {
  return db().prepare('SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?').get(id) as unknown as Project | undefined;
}

export function saveProject(p: Omit<Project, 'id' | 'client_name'> & { id?: number }): number {
  const args = [p.client_id, p.name, p.role_title, p.hourly_rate_cents, p.invoice_label, p.notes ?? '', p.invoice_info ?? '', p.archived];
  if (p.id) {
    db().prepare('UPDATE projects SET client_id=?, name=?, role_title=?, hourly_rate_cents=?, invoice_label=?, notes=?, invoice_info=?, archived=? WHERE id=?').run(...args, p.id);
    return p.id;
  }
  const r = db().prepare('INSERT INTO projects (client_id, name, role_title, hourly_rate_cents, invoice_label, notes, invoice_info, archived) VALUES (?,?,?,?,?,?,?,?)').run(...args);
  return Number(r.lastInsertRowid);
}

// ---------- Temps ----------

export interface Cell {
  minutes: number;
  locked: boolean; // au moins une entrée déjà facturée
  notes: string;
}

/** Semaine : projet → date → cellule (somme des entrées du jour). */
export function weekEntries(start: string, end: string): Map<number, Map<string, Cell>> {
  const rows = db()
    .prepare(
      `SELECT project_id, date, sum(minutes) AS minutes, max(invoice_id IS NOT NULL OR billed_externally = 1) AS locked, group_concat(nullif(notes, ''), ' · ') AS notes
       FROM time_entries WHERE date BETWEEN ? AND ? GROUP BY project_id, date`,
    )
    .all(start, end) as Row[];
  const out = new Map<number, Map<string, Cell>>();
  for (const r of rows) {
    const pid = r.project_id as number;
    if (!out.has(pid)) out.set(pid, new Map());
    out.get(pid)!.set(r.date as string, { minutes: r.minutes as number, locked: !!r.locked, notes: (r.notes as string) ?? '' });
  }
  return out;
}

/** Projets ayant du temps dans la semaine précédente (pour « copier les lignes »). */
export function projectsWithTime(start: string, end: string): number[] {
  return (db().prepare('SELECT DISTINCT project_id FROM time_entries WHERE date BETWEEN ? AND ?').all(start, end) as Row[]).map((r) => r.project_id as number);
}

/**
 * Remplace le temps non facturé d'un projet pour un jour par une seule entrée.
 * Les entrées déjà facturées ne sont jamais touchées.
 */
export function setDayMinutes(projectId: number, date: string, minutes: number, notes?: string) {
  const d = db();
  const locked = d.prepare('SELECT count(*) AS c FROM time_entries WHERE project_id = ? AND date = ? AND (invoice_id IS NOT NULL OR billed_externally = 1)').get(projectId, date) as { c: number };
  if (locked.c > 0) return;
  const current = d.prepare('SELECT sum(minutes) AS m, group_concat(nullif(notes, \'\'), \' · \') AS n FROM time_entries WHERE project_id = ? AND date = ?').get(projectId, date) as { m: number | null; n: string | null };
  const newNotes = notes ?? current.n ?? '';
  if ((current.m ?? 0) === minutes && (current.n ?? '') === newNotes) return;
  d.prepare('DELETE FROM time_entries WHERE project_id = ? AND date = ? AND invoice_id IS NULL').run(projectId, date);
  if (minutes > 0) d.prepare('INSERT INTO time_entries (project_id, date, minutes, notes) VALUES (?, ?, ?, ?)').run(projectId, date, minutes, newNotes);
}

// ---------- Dépenses ----------

export const EXPENSE_CATEGORIES = {
  transport: { fr: 'Transport', en: 'Transportation' },
  hebergement: { fr: 'Hébergement', en: 'Lodging' },
  restauration: { fr: 'Restauration', en: 'Meals' },
  autres: { fr: 'Autres', en: 'Other' },
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;

export interface Expense {
  id: number;
  project_id: number;
  date: string;
  category: ExpenseCategory;
  description: string;
  amount_cents: number;
  tax_paid_cents: number;
  billable: number;
  taxable: number;
  receipt_file: string | null;
  receipt_name: string | null;
  invoice_id: number | null;
  billed_externally?: number;
  project_name?: string;
  client_name?: string;
  invoice_number?: string | null;
}

export function listExpenses(start: string, end: string): Expense[] {
  return db()
    .prepare(
      `SELECT e.*, p.name AS project_name, c.name AS client_name, i.number AS invoice_number
       FROM expenses e JOIN projects p ON p.id = e.project_id JOIN clients c ON c.id = p.client_id
       LEFT JOIN invoices i ON i.id = e.invoice_id
       WHERE e.date BETWEEN ? AND ? ORDER BY e.date DESC, e.id DESC`,
    )
    .all(start, end) as unknown as Expense[];
}

export function getExpense(id: number): Expense | undefined {
  return db().prepare('SELECT * FROM expenses WHERE id = ?').get(id) as unknown as Expense | undefined;
}

export function saveExpense(e: Omit<Expense, 'id' | 'invoice_id'> & { id?: number }): number {
  const args = [e.project_id, e.date, e.category, e.description, e.amount_cents, e.tax_paid_cents, e.billable, e.taxable, e.receipt_file, e.receipt_name];
  if (e.id) {
    db().prepare('UPDATE expenses SET project_id=?, date=?, category=?, description=?, amount_cents=?, tax_paid_cents=?, billable=?, taxable=?, receipt_file=?, receipt_name=? WHERE id=? AND invoice_id IS NULL AND billed_externally = 0').run(...args, e.id);
    return e.id;
  }
  const r = db().prepare('INSERT INTO expenses (project_id, date, category, description, amount_cents, tax_paid_cents, billable, taxable, receipt_file, receipt_name) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...args);
  return Number(r.lastInsertRowid);
}

export function removeExpense(id: number): boolean {
  return db().prepare('DELETE FROM expenses WHERE id = ? AND invoice_id IS NULL AND billed_externally = 0').run(id).changes > 0;
}

// ---------- Non facturé ----------

export interface UnbilledProject {
  project: Project;
  minutes: number;
  entryIds: number[];
}

export function unbilledFor(clientId: number, start: string, end: string): { projects: UnbilledProject[]; expenses: Expense[] } {
  const entries = db()
    .prepare(
      `SELECT t.id, t.project_id, t.minutes FROM time_entries t JOIN projects p ON p.id = t.project_id
       WHERE p.client_id = ? AND t.date BETWEEN ? AND ? AND t.invoice_id IS NULL AND t.billed_externally = 0 AND t.billable = 1 ORDER BY t.date`,
    )
    .all(clientId, start, end) as Row[];
  const byProject = new Map<number, UnbilledProject>();
  for (const e of entries) {
    const pid = e.project_id as number;
    if (!byProject.has(pid)) byProject.set(pid, { project: getProject(pid)!, minutes: 0, entryIds: [] });
    const u = byProject.get(pid)!;
    u.minutes += e.minutes as number;
    u.entryIds.push(e.id as number);
  }
  const expenses = db()
    .prepare(
      `SELECT e.*, p.name AS project_name FROM expenses e JOIN projects p ON p.id = e.project_id
       WHERE p.client_id = ? AND e.date BETWEEN ? AND ? AND e.invoice_id IS NULL AND e.billed_externally = 0 AND e.billable = 1 ORDER BY e.date`,
    )
    .all(clientId, start, end) as unknown as Expense[];
  return { projects: [...byProject.values()], expenses };
}

/** Total non facturé par client (toutes dates), pour le tableau de bord. */
export function unbilledSummary(): { client_id: number; client_name: string; minutes: number; amount_cents: number; expenses_cents: number; oldest: string }[] {
  return db()
    .prepare(
      `SELECT c.id AS client_id, c.name AS client_name,
              coalesce(sum(t.minutes), 0) AS minutes,
              coalesce(sum(round(t.minutes * p.hourly_rate_cents / 60.0)), 0) AS amount_cents,
              (SELECT coalesce(sum(e.amount_cents), 0) FROM expenses e JOIN projects p2 ON p2.id = e.project_id
                 WHERE p2.client_id = c.id AND e.invoice_id IS NULL AND e.billed_externally = 0 AND e.billable = 1) AS expenses_cents,
              min(t.date) AS oldest
       FROM clients c JOIN projects p ON p.client_id = c.id
       LEFT JOIN time_entries t ON t.project_id = p.id AND t.invoice_id IS NULL AND t.billed_externally = 0 AND t.billable = 1
       GROUP BY c.id HAVING minutes > 0 OR expenses_cents > 0 ORDER BY c.name COLLATE NOCASE`,
    )
    .all() as never;
}

// ---------- Factures ----------

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'void';
export const STATUS_LABELS: Record<InvoiceStatus, string> = { draft: 'Brouillon', issued: 'Émise', paid: 'Payée', void: 'Annulée' };

export interface BillTo {
  name: string;
  address: string;
  phone: string;
  attention: string;
}

export interface Invoice {
  id: number;
  number: string;
  client_id: number;
  status: InvoiceStatus;
  period_start: string;
  period_end: string;
  issue_date: string;
  due_date: string;
  subject: string;
  extra_info: string;
  notes: string;
  issuer: Company & { taxNumbers: Record<string, string> };
  bill_to: BillTo;
  taxes: TaxLine[];
  subtotal_cents: number;
  total_cents: number;
  paid_date: string | null;
  lines: (InvoiceLine & { id: number })[];
  terms_days: number;
  free: number; // 1 : facture libre, lignes saisies à la main
}

function rowToInvoice(r: Row): Invoice {
  const lines = (db().prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position, id').all(r.id as number) as Row[]).map((l) => ({
    id: l.id as number,
    kind: l.kind as InvoiceLine['kind'],
    description: l.description as string,
    minutes: l.minutes as number,
    unitPriceCents: l.unit_price_cents as number,
    amountCents: l.amount_cents as number,
    taxable: !!l.taxable,
    flat: !!l.flat,
  }));
  const issue = r.issue_date as string;
  const due = r.due_date as string;
  return {
    ...(r as unknown as Invoice),
    issuer: JSON.parse(r.issuer as string),
    bill_to: JSON.parse(r.bill_to as string),
    taxes: JSON.parse(r.taxes as string),
    lines,
    terms_days: Math.round((Date.parse(due) - Date.parse(issue)) / 86_400_000),
  };
}

export function getInvoice(id: number): Invoice | undefined {
  const r = db().prepare('SELECT * FROM invoices WHERE id = ?').get(id) as Row | undefined;
  return r ? rowToInvoice(r) : undefined;
}

export function listInvoices(): (Omit<Invoice, 'lines' | 'issuer' | 'bill_to' | 'taxes'> & { client_name: string })[] {
  return db()
    .prepare('SELECT i.*, c.name AS client_name FROM invoices i JOIN clients c ON c.id = i.client_id ORDER BY i.issue_date DESC, i.number DESC')
    .all() as never;
}

function taxDefsFor(clientId: number): TaxDef[] {
  const client = getClient(clientId)!;
  const profile = getTaxProfile(client.tax_profile_id);
  const numbers = getSetting<Record<string, string>>('tax_numbers');
  return (profile?.taxes ?? []).map((t) => ({ ...t, number: numbers[t.code] ?? '' }));
}

function nextNumber(year: number): string {
  const all = (db().prepare('SELECT number FROM invoices').all() as Row[]).map((r) => r.number as string);
  const floor = getSetting<InvoiceSettings>('invoice').floor?.[String(year)] ?? 0;
  return nextInvoiceNumber(all, year, floor);
}

export function previewNextNumber(issueDate: string): string {
  return nextNumber(parseInt(issueDate.slice(0, 4), 10));
}

function lineForProject(u: UnbilledProject, periodStart: string): InvoiceLine {
  const p = u.project;
  const desc = p.invoice_label
    ? renderLabel(p.invoice_label, periodStart, { project: p.name, role: p.role_title })
    : [p.role_title, p.name].filter(Boolean).join(' – ');
  return serviceLine(desc, u.minutes, p.hourly_rate_cents);
}

function lineForExpense(e: Expense): InvoiceLine {
  const cat = EXPENSE_CATEGORIES[e.category];
  const desc = `${cat.fr} / ${cat.en}${e.description ? ' – ' + e.description : ''} (${e.date})`;
  return expenseLine(desc, e.amount_cents, !!e.taxable);
}

/** Lignes et totaux qu'aurait une facture (aperçu et création utilisent le même calcul). */
export function draftPreview(clientId: number, periodStart: string, periodEnd: string) {
  const { projects, expenses } = unbilledFor(clientId, periodStart, periodEnd);
  const lines = [...projects.map((u) => lineForProject(u, periodStart)), ...expenses.map(lineForExpense)];
  return { projects, expenses, lines, totals: computeTotals(lines, taxDefsFor(clientId)) };
}

/** Insère un brouillon : numéro, émetteur, client et taxes sont figés ici. À appeler dans une transaction. */
function insertDraft(d: { clientId: number; periodStart: string; periodEnd: string; issueDate: string; extraInfo: string; free: boolean; lines: (InvoiceLine & { projectId?: number })[] }): number {
  const client = getClient(d.clientId);
  if (!client) throw new Error('Client introuvable');
  const totals = computeTotals(d.lines, taxDefsFor(d.clientId));
  const company = getSetting<Company>('company');
  const inv = getSetting<InvoiceSettings>('invoice');
  const billTo: BillTo = { name: client.name, address: client.address, phone: client.phone, attention: client.attention };
  const r = db()
    .prepare(
      `INSERT INTO invoices (number, client_id, status, period_start, period_end, issue_date, due_date, subject, extra_info, notes, issuer, bill_to, taxes, subtotal_cents, total_cents, free)
       VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      nextNumber(parseInt(d.issueDate.slice(0, 4), 10)),
      d.clientId,
      d.periodStart,
      d.periodEnd,
      d.issueDate,
      dueDate(d.issueDate, client.terms_days),
      inv.subject ?? '',
      d.extraInfo,
      inv.notes ?? '',
      JSON.stringify({ ...company, taxNumbers: getSetting('tax_numbers') }),
      JSON.stringify(billTo),
      JSON.stringify(totals.taxes),
      totals.subtotalCents,
      totals.totalCents,
      d.free ? 1 : 0,
    );
  const id = Number(r.lastInsertRowid);
  insertLines(id, d.lines);
  return id;
}

function insertLines(invoiceId: number, lines: (InvoiceLine & { projectId?: number })[]) {
  const ins = db().prepare('INSERT INTO invoice_lines (invoice_id, position, kind, description, minutes, unit_price_cents, amount_cents, taxable, project_id, flat) VALUES (?,?,?,?,?,?,?,?,?,?)');
  lines.forEach((l, i) => ins.run(invoiceId, i, l.kind, l.description, l.minutes, l.unitPriceCents, l.amountCents, l.taxable ? 1 : 0, l.projectId ?? null, l.flat ? 1 : 0));
}

function linkTime(invoiceId: number, projects: UnbilledProject[]) {
  const link = db().prepare('UPDATE time_entries SET invoice_id = ? WHERE id = ?');
  for (const u of projects) for (const eid of u.entryIds) link.run(invoiceId, eid);
}

/** Crée un brouillon avec tout le temps et les dépenses non facturés du client pour la période. */
export function createDraftInvoice(clientId: number, periodStart: string, periodEnd: string, issueDate: string): number {
  return tx(() => {
    if (!getClient(clientId)) throw new Error('Client introuvable');
    const { projects, expenses, lines } = draftPreview(clientId, periodStart, periodEnd);
    if (lines.length === 0) throw new Error('Rien à facturer pour cette période.');
    const owners = [...projects.map((u) => u.project.id), ...expenses.map((e) => e.project_id)];
    const id = insertDraft({
      clientId, periodStart, periodEnd, issueDate, free: false,
      extraInfo: [...new Set(projects.map((u) => (u.project.invoice_info ?? '').trim()).filter(Boolean))].join('\n'),
      lines: lines.map((l, i) => ({ ...l, projectId: owners[i] })),
    });
    linkTime(id, projects);
    const linkExp = db().prepare('UPDATE expenses SET invoice_id = ? WHERE id = ?');
    for (const e of expenses) linkExp.run(id, e.id);
    return id;
  });
}

/**
 * Facture libre (retainer, forfait) : lignes saisies à la main, indépendantes de la feuille de temps.
 * `coverTime` rattache le temps non facturé de la période à la facture, sans changer son montant,
 * pour qu'il ne reste pas « à facturer ». Les dépenses ne sont jamais rattachées.
 */
export function createFreeInvoice(d: { clientId: number; periodStart: string; periodEnd: string; issueDate: string; extraInfo: string; lines: InvoiceLine[]; coverTime: boolean }): number {
  return tx(() => {
    if (d.lines.length === 0) throw new Error('Ajoute au moins une ligne.');
    const id = insertDraft({ ...d, free: true });
    if (d.coverTime) linkTime(id, unbilledFor(d.clientId, d.periodStart, d.periodEnd).projects);
    return id;
  });
}

/** Dernière facture libre (ou importée de Harvest) du client : sert de modèle pour la suivante. */
export function lastFreeInvoice(clientId: number): Invoice | undefined {
  const r = db()
    .prepare("SELECT id FROM invoices WHERE client_id = ? AND status != 'void' AND (free = 1 OR harvest_id IS NOT NULL) ORDER BY issue_date DESC, number DESC LIMIT 1")
    .get(clientId) as { id: number } | undefined;
  return r ? getInvoice(r.id) : undefined;
}

/** Lignes proposées : celles de la dernière facture (mois mis à jour), sinon une ligne par projet actif. */
export function suggestFreeLines(clientId: number, periodStart: string): { source?: Invoice; lines: { description: string; minutes: number | null; unitPriceCents: number }[]; extraInfo: string } {
  const source = lastFreeInvoice(clientId);
  const projects = listProjects({ clientId });
  const extraInfo = source?.extra_info || (projects.length === 1 ? (projects[0].invoice_info ?? '') : '');
  const services = source?.lines.filter((l) => l.kind === 'service') ?? [];
  if (services.length) {
    return { source, extraInfo, lines: services.map((l) => ({ description: relabelMonth(l.description.replace(/\s*\n\s*/g, ' '), periodStart), minutes: l.flat ? null : l.minutes, unitPriceCents: l.unitPriceCents })) };
  }
  const lines = projects.map((project) => {
    const l = lineForProject({ project, minutes: 0, entryIds: [] }, periodStart);
    return { description: l.description, minutes: 0, unitPriceCents: l.unitPriceCents };
  });
  return { extraInfo, lines };
}

/** Brouillon seulement : textes, dates, descriptions et taux des lignes. Recalcule les totaux. `freeLines` remplace toutes les lignes d'une facture libre. */
export function updateDraft(
  id: number,
  patch: { subject: string; extraInfo?: string; notes: string; issueDate: string; dueDate: string; lines: { id: number; description: string; unitPriceCents: number }[]; freeLines?: InvoiceLine[] },
) {
  tx(() => {
    const inv = getInvoice(id);
    if (!inv || inv.status !== 'draft') throw new Error('Seul un brouillon est modifiable.');
    if (patch.freeLines) {
      if (!inv.free) throw new Error('Les heures de cette facture viennent de la feuille de temps.');
      if (patch.freeLines.length === 0) throw new Error('Garde au moins une ligne.');
      db().prepare('DELETE FROM invoice_lines WHERE invoice_id = ?').run(id);
      insertLines(id, patch.freeLines);
    }
    const upd = db().prepare('UPDATE invoice_lines SET description = ?, unit_price_cents = ?, amount_cents = ? WHERE id = ? AND invoice_id = ?');
    for (const p of patch.lines) {
      const line = inv.lines.find((l) => l.id === p.id);
      if (!line || inv.free) continue;
      const updated = line.kind === 'service' ? serviceLine(p.description, line.minutes, p.unitPriceCents) : expenseLine(p.description, p.unitPriceCents, line.taxable);
      upd.run(updated.description, updated.unitPriceCents, updated.amountCents, p.id, id);
    }
    const fresh = getInvoice(id)!;
    const totals = computeTotals(fresh.lines, taxDefsFor(inv.client_id));
    let number = inv.number;
    if (patch.issueDate.slice(0, 4) !== inv.issue_date.slice(0, 4)) {
      db().prepare("UPDATE invoices SET number = number || '-tmp' WHERE id = ?").run(id);
      number = nextNumber(parseInt(patch.issueDate.slice(0, 4), 10));
    }
    db()
      .prepare('UPDATE invoices SET number=?, subject=?, extra_info=?, notes=?, issue_date=?, due_date=?, taxes=?, subtotal_cents=?, total_cents=? WHERE id=?')
      .run(number, patch.subject, patch.extraInfo ?? inv.extra_info ?? '', patch.notes, patch.issueDate, patch.dueDate, JSON.stringify(totals.taxes), totals.subtotalCents, totals.totalCents, id);
  });
}

export function setInvoiceStatus(id: number, status: InvoiceStatus, paidDate?: string) {
  const inv = getInvoice(id);
  if (!inv) return;
  const allowed: Record<InvoiceStatus, InvoiceStatus[]> = { draft: ['issued'], issued: ['paid', 'void'], paid: ['issued'], void: [] };
  if (!allowed[inv.status].includes(status)) throw new Error(`Passage ${inv.status} → ${status} impossible.`);
  tx(() => {
    db().prepare('UPDATE invoices SET status = ?, paid_date = ? WHERE id = ?').run(status, status === 'paid' ? (paidDate ?? null) : null, id);
    // Une facture annulée libère son temps et ses dépenses (elles pourront être refacturées) ; son numéro reste pris.
    if (status === 'void') {
      db().prepare('UPDATE time_entries SET invoice_id = NULL WHERE invoice_id = ?').run(id);
      db().prepare('UPDATE expenses SET invoice_id = NULL WHERE invoice_id = ?').run(id);
    }
  });
}

/** Supprime un brouillon et libère son temps et ses dépenses. */
export function discardDraft(id: number): boolean {
  return tx(() => {
    const inv = getInvoice(id);
    if (!inv || inv.status !== 'draft') return false;
    db().prepare('UPDATE time_entries SET invoice_id = NULL WHERE invoice_id = ?').run(id);
    db().prepare('UPDATE expenses SET invoice_id = NULL WHERE invoice_id = ?').run(id);
    db().prepare('DELETE FROM invoices WHERE id = ?').run(id);
    return true;
  });
}

/**
 * Temps d'une facture. Les forfaits importés de Harvest ne sont pas liés à leurs entrées :
 * on montre alors le temps du client pendant la période de la facture.
 */
export function invoiceTimeDetail(id: number): { date: string; project: string; minutes: number; notes: string }[] {
  const linked = db()
    .prepare('SELECT t.date, p.name AS project, t.minutes, t.notes FROM time_entries t JOIN projects p ON p.id = t.project_id WHERE t.invoice_id = ? ORDER BY t.date, p.name')
    .all(id) as never as { date: string; project: string; minutes: number; notes: string }[];
  if (linked.length) return linked;
  return db()
    .prepare(
      `SELECT t.date, p.name AS project, t.minutes, t.notes FROM invoices i
       JOIN projects p ON p.client_id = i.client_id JOIN time_entries t ON t.project_id = p.id
       WHERE i.id = ? AND i.harvest_id IS NOT NULL AND t.invoice_id IS NULL AND t.billed_externally = 1 AND t.date BETWEEN i.period_start AND i.period_end
       ORDER BY t.date, p.name`,
    )
    .all(id) as never;
}

// ---------- Rapports ----------

export interface ProjectHours {
  client_id: number;
  client_name: string;
  project_id: number;
  project_name: string;
  role_title: string;
  rate_cents: number;
  minutes: number;
  billable_minutes: number;
  days: number;
  value_cents: number; // heures facturables × taux actuel du projet
}

/** Heures par projet sur une période (rapport mensuel des activités). */
export function hoursByProject(start: string, end: string): ProjectHours[] {
  return db()
    .prepare(
      `SELECT c.id AS client_id, c.name AS client_name, p.id AS project_id, p.name AS project_name, p.role_title,
              p.hourly_rate_cents AS rate_cents, sum(t.minutes) AS minutes,
              sum(CASE WHEN t.billable = 1 THEN t.minutes ELSE 0 END) AS billable_minutes,
              count(DISTINCT t.date) AS days,
              cast(round(sum(CASE WHEN t.billable = 1 THEN t.minutes ELSE 0 END) * p.hourly_rate_cents / 60.0) AS INTEGER) AS value_cents
       FROM time_entries t JOIN projects p ON p.id = t.project_id JOIN clients c ON c.id = p.client_id
       WHERE t.date BETWEEN ? AND ?
       GROUP BY p.id ORDER BY c.name COLLATE NOCASE, p.name COLLATE NOCASE`,
    )
    .all(start, end) as never;
}

/** Détail jour par jour d'une période : date, client, projet, heures, notes. */
export function dailyActivity(start: string, end: string): { date: string; client_name: string; project_name: string; minutes: number; notes: string }[] {
  return db()
    .prepare(
      `SELECT t.date, c.name AS client_name, p.name AS project_name, sum(t.minutes) AS minutes,
              coalesce(group_concat(nullif(t.notes, ''), char(10)), '') AS notes
       FROM time_entries t JOIN projects p ON p.id = t.project_id JOIN clients c ON c.id = p.client_id
       WHERE t.date BETWEEN ? AND ?
       GROUP BY t.date, p.id ORDER BY t.date, c.name COLLATE NOCASE, p.name COLLATE NOCASE`,
    )
    .all(start, end) as never;
}

export function taxReport(start: string, end: string) {
  const rows = db()
    .prepare("SELECT number, issue_date, subtotal_cents, total_cents, taxes, status FROM invoices WHERE status IN ('issued', 'paid') AND issue_date BETWEEN ? AND ? ORDER BY issue_date")
    .all(start, end) as Row[];
  const byCode: Record<string, number> = {};
  let subtotal = 0, total = 0;
  for (const r of rows) {
    subtotal += r.subtotal_cents as number;
    total += r.total_cents as number;
    for (const t of JSON.parse(r.taxes as string) as TaxLine[]) byCode[t.code] = (byCode[t.code] ?? 0) + t.amountCents;
  }
  return { count: rows.length, subtotal, total, byCode };
}
