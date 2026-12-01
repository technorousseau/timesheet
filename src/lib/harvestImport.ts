// Import de l'historique Harvest (API v2) : clients, projets, temps, dépenses et factures.
// Les montants et taxes des factures sont repris tels quels de Harvest (jamais recalculés).
// Chaque objet garde son harvest_id : relancer l'import n'ajoute que ce qui manque.
import { getDb } from './db.ts';
import type { Company } from './repo.ts';

type Ref = { id: number; name?: string; number?: string } | null;

export interface HarvestData {
  clients: { id: number; name: string; is_active: boolean; address: string | null }[];
  projects: { id: number; name: string; is_active: boolean; client: { id: number } }[];
  time_entries: {
    id: number;
    spent_date: string;
    hours: number;
    notes: string | null;
    billable: boolean;
    billable_rate: number | null;
    is_billed: boolean;
    project: { id: number };
    task: { name: string } | null;
    invoice: Ref;
  }[];
  expenses: {
    id: number;
    spent_date: string;
    notes: string | null;
    total_cost: number;
    billable: boolean;
    is_billed: boolean;
    project: { id: number };
    expense_category: { name: string } | null;
    invoice: Ref;
  }[];
  invoices: {
    id: number;
    number: string;
    client: { id: number };
    state: string;
    amount: number;
    tax: number | null;
    tax_amount: number;
    tax2: number | null;
    tax2_amount: number;
    subject: string | null;
    notes: string | null;
    issue_date: string;
    due_date: string;
    paid_date: string | null;
    period_start: string | null;
    period_end: string | null;
    line_items: { kind: string; description: string | null; quantity: number; unit_price: number; amount: number; taxed: boolean; project: Ref }[];
  }[];
}

export interface ImportOptions {
  /** Les factures émises avant cette date (AAAA-MM-JJ) sont marquées payées ; les autres restent « émises ». */
  paidBefore: string;
  /** false = simulation : tout est fait dans une transaction annulée à la fin. */
  apply: boolean;
}

export interface ImportReport {
  created: { clients: number; projects: number; invoices: number; time: number; expenses: number };
  matched: { clients: number; projects: number };
  skipped: { invoices: string[]; time: number; expenses: number };
  time: { linked: number; billedExternally: number; unbilled: number; unbilledByClient: Record<string, number> };
  invoices: { issued: string[]; paid: number; subtotalCents: number; taxCents: number; totalCents: number; byYear: Record<string, { count: number; totalCents: number }> };
  warnings: string[];
}

export const cents = (n: number | null | undefined) => Math.round((n ?? 0) * 100);
const clean = (s: string | null | undefined) => (s ?? '').replace(/\r/g, '').trim();
/** « 2026 - 029 » → « 2026-029 » */
export const invoiceNumber = (n: string) => n.replace(/\s*-\s*/g, '-').trim();

export const EXPENSE_CATEGORY: Record<string, string> = {
  Transportation: 'transport',
  Mileage: 'transport',
  Lodging: 'hebergement',
  Meals: 'restauration',
  Entertainment: 'restauration',
};

const lastDayOfMonth = (d: string) => {
  const [y, m] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) === d;
};

/**
 * Harvest ne lie pas toujours le temps aux factures (forfaits mensuels saisis à la main).
 * Le temps non lié d'un client est considéré facturé s'il précède la dernière facture de ce client
 * (ou tombe le jour même si cette facture est datée du dernier jour du mois).
 * Un client sans aucune facture dans Harvest : tout son temps est considéré facturé (historique).
 */
export function billedOutside(date: string, lastInvoiceDate: string | undefined): boolean {
  if (!lastInvoiceDate) return true;
  return date < lastInvoiceDate || (date === lastInvoiceDate && lastDayOfMonth(date));
}

/** Période d'une facture sans temps lié : mois précédent si émise en début de mois, sinon le mois de la date d'émission. */
export function guessPeriod(issueDate: string): [string, string] {
  let [y, m] = issueDate.split('-').map(Number);
  if (Number(issueDate.slice(8, 10)) <= 5) {
    m -= 1;
    if (m === 0) (m = 12), (y -= 1);
  }
  const mm = String(m).padStart(2, '0');
  return [`${y}-${mm}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}

export function importHarvest(data: HarvestData, opts: ImportOptions): ImportReport {
  const db = getDb();
  const r: ImportReport = {
    created: { clients: 0, projects: 0, invoices: 0, time: 0, expenses: 0 },
    matched: { clients: 0, projects: 0 },
    skipped: { invoices: [], time: 0, expenses: 0 },
    time: { linked: 0, billedExternally: 0, unbilled: 0, unbilledByClient: {} },
    invoices: { issued: [], paid: 0, subtotalCents: 0, taxCents: 0, totalCents: 0, byYear: {} },
    warnings: [],
  };
  const get = <T>(sql: string, ...a: (string | number | null)[]) => db.prepare(sql).get(...a) as T | undefined;
  const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);

  db.exec('BEGIN IMMEDIATE');
  try {
    const manual = get<{ c: number }>('SELECT count(*) AS c FROM time_entries WHERE harvest_id IS NULL')!.c;
    if (manual > 0) r.warnings.push(`${manual} entrée(s) de temps saisie(s) dans l'app existent déjà : vérifie qu'elles ne doublent pas le temps Harvest des mêmes jours.`);
    // ---------- Clients ----------
    const clientId = new Map<number, number>();
    const clientName = new Map<number, string>();
    for (const c of data.clients) {
      clientName.set(c.id, c.name);
      let row = get<{ id: number }>('SELECT id FROM clients WHERE harvest_id = ?', c.id);
      if (!row) {
        row = get<{ id: number }>('SELECT id FROM clients WHERE harvest_id IS NULL AND lower(trim(name)) = lower(trim(?))', c.name);
        if (row) {
          run('UPDATE clients SET harvest_id = ? WHERE id = ?', c.id, row.id);
          r.matched.clients++;
        }
      }
      if (!row) {
        const ins = run(
          'INSERT INTO clients (name, address, tax_profile_id, terms_days, archived, harvest_id) VALUES (?, ?, 1, 30, ?, ?)',
          c.name.trim(),
          clean(c.address),
          c.is_active ? 0 : 1,
          c.id,
        );
        row = { id: Number(ins.lastInsertRowid) };
        r.created.clients++;
      }
      clientId.set(c.id, row.id);
    }

    // ---------- Projets : poste = tâche la plus fréquente, taux = le plus récent ----------
    const roleCount = new Map<number, Map<string, number>>();
    const lastRate = new Map<number, { date: string; rate: number }>();
    for (const t of data.time_entries) {
      const task = t.task?.name?.trim();
      if (task) {
        const m = roleCount.get(t.project.id) ?? new Map<string, number>();
        m.set(task, (m.get(task) ?? 0) + 1);
        roleCount.set(t.project.id, m);
      }
      if (t.billable_rate != null) {
        const cur = lastRate.get(t.project.id);
        if (!cur || t.spent_date >= cur.date) lastRate.set(t.project.id, { date: t.spent_date, rate: t.billable_rate });
      }
    }
    const projectId = new Map<number, number>();
    const projectClient = new Map<number, number>(); // projet Harvest → client Harvest
    for (const p of data.projects) {
      projectClient.set(p.id, p.client.id);
      const cid = clientId.get(p.client.id);
      if (!cid) {
        r.warnings.push(`Projet « ${p.name} » : client Harvest ${p.client.id} absent, ignoré.`);
        continue;
      }
      let row = get<{ id: number }>('SELECT id FROM projects WHERE harvest_id = ?', p.id);
      if (!row) {
        row = get<{ id: number }>('SELECT id FROM projects WHERE harvest_id IS NULL AND client_id = ? AND lower(trim(name)) = lower(trim(?))', cid, p.name);
        if (row) {
          run('UPDATE projects SET harvest_id = ? WHERE id = ?', p.id, row.id);
          r.matched.projects++;
        }
      }
      if (!row) {
        const roles = [...(roleCount.get(p.id) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]);
        const ins = run(
          'INSERT INTO projects (client_id, name, role_title, hourly_rate_cents, archived, harvest_id) VALUES (?, ?, ?, ?, ?, ?)',
          cid,
          p.name.trim(),
          roles[0]?.[0] ?? '',
          cents(lastRate.get(p.id)?.rate),
          p.is_active ? 0 : 1,
          p.id,
        );
        row = { id: Number(ins.lastInsertRowid) };
        r.created.projects++;
      }
      projectId.set(p.id, row.id);
    }

    // ---------- Factures ----------
    const company = JSON.parse(get<{ value: string }>("SELECT value FROM settings WHERE key = 'company'")?.value ?? '{}') as Company;
    const taxNumbers = JSON.parse(get<{ value: string }>("SELECT value FROM settings WHERE key = 'tax_numbers'")?.value ?? '{}') as Record<string, string>;
    const issuer = JSON.stringify({ ...company, taxNumbers });
    const clientAddress = new Map(data.clients.map((c) => [c.id, clean(c.address)]));
    const entryDates = new Map<number, string[]>();
    for (const t of data.time_entries) if (t.invoice) entryDates.set(t.invoice.id, [...(entryDates.get(t.invoice.id) ?? []), t.spent_date]);
    const invoiceId = new Map<number, number>();
    const lastInvoiceDate = new Map<number, string>(); // client Harvest → date de la dernière facture
    const insLine = db.prepare('INSERT INTO invoice_lines (invoice_id, position, kind, description, minutes, unit_price_cents, amount_cents, taxable, project_id) VALUES (?,?,?,?,?,?,?,?,?)');

    for (const h of [...data.invoices].sort((a, b) => a.issue_date.localeCompare(b.issue_date))) {
      const cur = lastInvoiceDate.get(h.client.id);
      if (!cur || h.issue_date > cur) lastInvoiceDate.set(h.client.id, h.issue_date);
      const number = invoiceNumber(h.number);
      const existing = get<{ id: number; harvest_id: number | null }>('SELECT id, harvest_id FROM invoices WHERE harvest_id = ? OR number = ?', h.id, number);
      if (existing) {
        if (existing.harvest_id === h.id) invoiceId.set(h.id, existing.id);
        else r.skipped.invoices.push(number);
        continue;
      }
      const cid = clientId.get(h.client.id);
      if (!cid) {
        r.warnings.push(`Facture ${number} : client absent, ignorée.`);
        continue;
      }
      const taxes = [];
      if (h.tax != null) taxes.push({ code: 'TPS', labelFr: 'TPS', labelEn: 'GST', rate: Math.round(h.tax * 1000), number: taxNumbers.TPS ?? '', amountCents: cents(h.tax_amount) });
      if (h.tax2 != null) taxes.push({ code: 'TVQ', labelFr: 'TVQ', labelEn: 'QST', rate: Math.round(h.tax2 * 1000), number: taxNumbers.TVQ ?? '', amountCents: cents(h.tax2_amount) });
      const subtotal = h.line_items.reduce((s, l) => s + cents(l.amount), 0);
      const taxTotal = taxes.reduce((s, t) => s + t.amountCents, 0);
      const total = cents(h.amount);
      if (subtotal + taxTotal !== total) r.warnings.push(`Facture ${number} : lignes + taxes = ${(subtotal + taxTotal) / 100} ≠ total Harvest ${total / 100} (total Harvest conservé).`);
      const dates = (entryDates.get(h.id) ?? []).sort();
      const [ps, pe] = h.period_start && h.period_end ? [h.period_start, h.period_end] : dates.length ? [dates[0], dates[dates.length - 1]] : guessPeriod(h.issue_date);
      const paid = h.state === 'paid' || h.issue_date < opts.paidBefore;
      const ins = run(
        `INSERT INTO invoices (number, client_id, status, period_start, period_end, issue_date, due_date, subject, notes, issuer, bill_to, taxes, subtotal_cents, total_cents, paid_date, harvest_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        number,
        cid,
        paid ? 'paid' : 'issued',
        ps,
        pe,
        h.issue_date,
        h.due_date || h.issue_date,
        clean(h.subject),
        clean(h.notes),
        issuer,
        JSON.stringify({ name: clientName.get(h.client.id) ?? '', address: clientAddress.get(h.client.id) ?? '', phone: '', attention: '' }),
        JSON.stringify(taxes),
        subtotal,
        total,
        paid ? h.paid_date : null,
        h.id,
      );
      const id = Number(ins.lastInsertRowid);
      h.line_items.forEach((l, i) => {
        const service = l.kind !== 'Product';
        insLine.run(
          id,
          i,
          service ? 'service' : 'expense',
          clean(l.description),
          service ? Math.round(l.quantity * 60) : 0,
          cents(l.unit_price),
          cents(l.amount),
          l.taxed ? 1 : 0,
          (l.project && projectId.get(l.project.id)) ?? null,
        );
      });
      invoiceId.set(h.id, id);
      r.created.invoices++;
      if (paid) r.invoices.paid++;
      else r.invoices.issued.push(number);
      r.invoices.subtotalCents += subtotal;
      r.invoices.taxCents += taxTotal;
      r.invoices.totalCents += total;
      const y = number.slice(0, 4);
      const by = (r.invoices.byYear[y] ??= { count: 0, totalCents: 0 });
      by.count++;
      by.totalCents += total;
    }

    // ---------- Temps ----------
    const insTime = db.prepare('INSERT INTO time_entries (project_id, date, minutes, notes, billable, invoice_id, billed_externally, harvest_id) VALUES (?,?,?,?,?,?,?,?)');
    for (const t of data.time_entries) {
      const pid = projectId.get(t.project.id);
      const minutes = Math.round(t.hours * 60);
      if (minutes < 0) r.warnings.push(`Temps négatif ignoré (${t.hours} h le ${t.spent_date}, ${clientName.get(projectClient.get(t.project.id) ?? 0) ?? '?'}) : l'app n'accepte que des durées positives.`);
      if (!pid || minutes <= 0 || get('SELECT 1 FROM time_entries WHERE harvest_id = ?', t.id)) {
        r.skipped.time++;
        continue;
      }
      const hc = projectClient.get(t.project.id)!;
      const inv = t.invoice ? invoiceId.get(t.invoice.id) ?? null : null;
      const external = inv ? 0 : t.is_billed || !t.billable || billedOutside(t.spent_date, lastInvoiceDate.get(hc)) ? 1 : 0;
      insTime.run(pid, t.spent_date, minutes, clean(t.notes), t.billable ? 1 : 0, inv, external, t.id);
      r.created.time++;
      if (inv) r.time.linked++;
      else if (external) r.time.billedExternally++;
      else {
        r.time.unbilled++;
        const n = clientName.get(hc) ?? '?';
        r.time.unbilledByClient[n] = (r.time.unbilledByClient[n] ?? 0) + minutes;
      }
    }

    // ---------- Dépenses ----------
    const insExp = db.prepare('INSERT INTO expenses (project_id, date, category, description, amount_cents, billable, taxable, invoice_id, billed_externally, harvest_id) VALUES (?,?,?,?,?,?,1,?,?,?)');
    for (const e of data.expenses) {
      const pid = projectId.get(e.project.id);
      if (!pid || get('SELECT 1 FROM expenses WHERE harvest_id = ?', e.id)) {
        r.skipped.expenses++;
        continue;
      }
      const inv = e.invoice ? invoiceId.get(e.invoice.id) ?? null : null;
      const hc = projectClient.get(e.project.id)!;
      const external = inv ? 0 : e.is_billed || !e.billable || billedOutside(e.spent_date, lastInvoiceDate.get(hc)) ? 1 : 0;
      const cat = EXPENSE_CATEGORY[e.expense_category?.name ?? ''] ?? 'autres';
      insExp.run(pid, e.spent_date, cat, clean(e.notes), cents(e.total_cost), e.billable ? 1 : 0, inv, external, e.id);
      r.created.expenses++;
    }

    // Le prochain numéro doit suivre le dernier numéro Harvest de chaque année.
    const inv = JSON.parse(get<{ value: string }>("SELECT value FROM settings WHERE key = 'invoice'")?.value ?? '{}');
    inv.floor ??= {};
    for (const h of data.invoices) {
      const m = /^(\d{4})-(\d+)$/.exec(invoiceNumber(h.number));
      if (m) inv.floor[m[1]] = Math.max(inv.floor[m[1]] ?? 0, Number(m[2]));
    }
    run("INSERT INTO settings (key, value) VALUES ('invoice', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(inv));

    db.exec(opts.apply ? 'COMMIT' : 'ROLLBACK');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return r;
}
