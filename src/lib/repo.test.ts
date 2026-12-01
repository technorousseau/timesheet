// Parcours complet sur une base temporaire : temps → brouillon → émission → verrouillage → annulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ts-test-'));
process.env.BACKUPS = 'off';
const repo = await import('./repo.ts');
const { getDb, DATA_DIR } = await import('./db.ts');
const { backupNow } = await import('./backup.ts');

test('facture de bout en bout, cas Garaga 2026-029 → 2026-030', () => {
  const clientId = repo.saveClient({ name: 'Garaga Inc.', address: '8500 25th Avenue', phone: '', attention: '', email: '', terms_days: 30, tax_profile_id: 1, archived: 0 });
  const projectId = repo.saveProject({ client_id: clientId, name: 'Retainer', role_title: 'Architecte de solution', hourly_rate_cents: 17500, invoice_label: 'Retainer Plan - {month} {year}', archived: 0 });
  // 17 jours × 5 h = 85 h en novembre, plus 3 h en décembre qui ne doivent pas être facturées
  for (let d = 2; d <= 18; d++) repo.setDayMinutes(projectId, `2026-11-${String(d).padStart(2, '0')}`, 300);
  repo.setDayMinutes(projectId, '2026-12-01', 180);
  const id = repo.createDraftInvoice(clientId, '2026-11-01', '2026-11-30', '2026-12-01');
  let inv = repo.getInvoice(id)!;
  assert.equal(inv.number, '2026-030');
  assert.equal(inv.due_date, '2026-12-31');
  assert.equal(inv.lines[0].description, 'Retainer Plan - November 2026');
  assert.equal(inv.total_cents, 1_710_253);
  assert.deepEqual(inv.taxes.map((t) => [t.code, t.amountCents, t.number]), [['TPS', 74_375, '831199682 RT0001'], ['TVQ', 148_378, '1218480914 TQ0001']]);

  // Rien de plus à facturer en novembre ; le temps facturé est verrouillé
  assert.throws(() => repo.createDraftInvoice(clientId, '2026-11-01', '2026-11-30', '2026-12-01'), /Rien à facturer/);
  repo.setDayMinutes(projectId, '2026-11-02', 60);
  assert.equal(repo.weekEntries('2026-11-02', '2026-11-02').get(projectId)!.get('2026-11-02')!.minutes, 300);

  // Modifier un brouillon recalcule les totaux ; un changement de taux du client ne touche pas la facture
  repo.updateDraft(id, { subject: 's', notes: 'n', issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [{ id: inv.lines[0].id, description: 'X', unitPriceCents: 10000 }] });
  inv = repo.getInvoice(id)!;
  assert.equal(inv.subtotal_cents, 850_000);
  repo.setInvoiceStatus(id, 'issued');
  repo.saveTaxProfileRates(1, { TPS: 6000, TVQ: 9975 });
  assert.equal(repo.getInvoice(id)!.taxes[0].rate, 5000);
  assert.throws(() => repo.updateDraft(id, { subject: '', notes: '', issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [] }), /brouillon/);

  // Annulation : le temps redevient facturable, le numéro reste pris
  repo.setInvoiceStatus(id, 'void');
  repo.saveTaxProfileRates(1, { TPS: 5000, TVQ: 9975 });
  const id2 = repo.createDraftInvoice(clientId, '2026-11-01', '2026-11-30', '2026-12-02');
  assert.equal(repo.getInvoice(id2)!.number, '2026-031');
  assert.equal(repo.getInvoice(id2)!.total_cents, 1_710_253);
  assert.equal(repo.discardDraft(id2), true);
  assert.equal(repo.unbilledFor(clientId, '2026-11-01', '2026-11-30').projects[0].minutes, 85 * 60);
});

test('copie de sécurité', () => {
  const f = backupNow(getDb(), DATA_DIR, '2026-12-01');
  assert.ok(existsSync(f));
});
