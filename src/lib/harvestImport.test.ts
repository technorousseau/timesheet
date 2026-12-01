// Import Harvest sur une base temporaire, avec des données fictives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ts-harvest-'));
process.env.BACKUPS = 'off';
const { importHarvest, billedOutside, guessPeriod, invoiceNumber } = await import('./harvestImport.ts');
const repo = await import('./repo.ts');
const { getDb } = await import('./db.ts');

const entry = (id: number, date: string, hours: number, invoice: number | null = null) => ({
  id, spent_date: date, hours, notes: 'n', billable: true, billable_rate: 100, is_billed: invoice !== null,
  project: { id: 10 }, task: { name: 'Conseiller' }, invoice: invoice ? { id: invoice } : null,
});
const data = {
  clients: [{ id: 1, name: 'Client Test', is_active: true, address: 'Rue 1\r\nVille' }, { id: 2, name: 'Ancien', is_active: false, address: null }],
  projects: [{ id: 10, name: 'Mandat', is_active: true, client: { id: 1 } }, { id: 20, name: 'Vieux', is_active: false, client: { id: 2 } }],
  time_entries: [
    entry(100, '2026-10-02', 2, 500), // lié à la facture
    entry(101, '2026-10-15', 3), // non lié mais avant la dernière facture → facturé hors app
    entry(102, '2026-11-03', 1.5), // après la dernière facture → à facturer
    { ...entry(103, '2021-01-04', 4), project: { id: 20 } }, // client sans facture → historique
  ],
  expenses: [{ id: 300, spent_date: '2026-11-04', notes: 'Taxi', total_cost: 12.5, billable: true, is_billed: false, project: { id: 10 }, expense_category: { name: 'Transportation' }, invoice: null }],
  invoices: [{
    id: 500, number: '2026 - 007', client: { id: 1 }, state: 'draft', amount: 114.98, tax: 5, tax_amount: 5, tax2: 9.975, tax2_amount: 9.98,
    subject: 'Facture', notes: '', issue_date: '2026-10-31', due_date: '2026-11-30', paid_date: null, period_start: null, period_end: null,
    line_items: [{ kind: 'Service', description: 'Conseil', quantity: 1, unit_price: 100, amount: 100, taxed: true, project: null }],
  }],
};

test('règles de l’import', () => {
  assert.equal(invoiceNumber('2026 - 029'), '2026-029');
  assert.equal(billedOutside('2026-10-30', '2026-10-31'), true);
  assert.equal(billedOutside('2026-10-31', '2026-10-31'), true); // fin de mois : incluse
  assert.equal(billedOutside('2026-12-01', '2026-12-01'), false);
  assert.equal(billedOutside('2020-01-01', undefined), true);
  assert.deepEqual(guessPeriod('2026-12-01'), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(guessPeriod('2026-01-02'), ['2025-12-01', '2025-12-31']);
  assert.deepEqual(guessPeriod('2026-10-31'), ['2026-10-01', '2026-10-31']);
});

test('simulation : rien n’est écrit', () => {
  const r = importHarvest(data, { paidBefore: '2026-01-01', apply: false });
  assert.equal(r.created.invoices, 1);
  assert.equal(repo.listInvoices().length, 0);
  assert.equal(repo.listClients(true).length, 0);
});

test('import, puis relance sans doublons', () => {
  const r = importHarvest(data, { paidBefore: '2026-01-01', apply: true });
  assert.deepEqual(r.created, { clients: 2, projects: 2, invoices: 1, time: 4, expenses: 1 });
  assert.deepEqual([r.time.linked, r.time.billedExternally, r.time.unbilled], [1, 2, 1]);

  const [inv] = repo.listInvoices();
  const full = repo.getInvoice(inv.id)!;
  assert.equal(full.number, '2026-007');
  assert.equal(full.status, 'issued');
  assert.equal(full.total_cents, 11_498);
  assert.deepEqual(full.taxes.map((t) => [t.code, t.rate, t.amountCents]), [['TPS', 5000, 500], ['TVQ', 9975, 998]]);
  assert.equal(full.lines[0].minutes, 60);
  assert.equal(full.bill_to.address, 'Rue 1\nVille');

  const client = repo.listClients(true).find((c) => c.name === 'Client Test')!;
  const project = repo.listProjects({ clientId: client.id })[0];
  assert.equal(project.role_title, 'Conseiller');
  assert.equal(project.hourly_rate_cents, 10_000);
  assert.equal(repo.listClients().length, 1); // « Ancien » est archivé

  // Seuls 1,5 h et le taxi restent à facturer ; le prochain numéro suit Harvest
  const u = repo.unbilledFor(client.id, '2026-01-01', '2026-12-31');
  assert.equal(u.projects[0].minutes, 90);
  assert.equal(u.expenses[0].amount_cents, 1250);
  assert.equal(repo.previewNextNumber('2026-12-01'), '2026-030'); // plancher 2026 déjà à 29

  // Détail du temps : lié à la facture ; sinon, temps facturé hors app pendant la période
  assert.deepEqual(repo.invoiceTimeDetail(inv.id).map((d) => d.date), ['2026-10-02']);
  getDb().exec(`UPDATE time_entries SET invoice_id = NULL, billed_externally = 1 WHERE harvest_id = 100; UPDATE invoices SET period_start = '2026-10-01', period_end = '2026-10-31' WHERE id = ${inv.id}`);
  assert.deepEqual(repo.invoiceTimeDetail(inv.id).map((d) => d.date), ['2026-10-02', '2026-10-15']);
  getDb().exec(`UPDATE time_entries SET invoice_id = ${inv.id}, billed_externally = 0 WHERE harvest_id = 100`);

  const again = importHarvest(data, { paidBefore: '2026-01-01', apply: true });
  assert.deepEqual(again.created, { clients: 0, projects: 0, invoices: 0, time: 0, expenses: 0 });
  assert.equal((getDb().prepare('SELECT count(*) AS c FROM time_entries').get() as { c: number }).c, 4);
});
