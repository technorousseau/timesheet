// Facture libre : retainer saisi à la main, avec ou sans temps dans la période.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ts-libre-'));
process.env.BACKUPS = 'off';
const repo = await import('./repo.ts');
const { invoicePdf } = await import('./pdf.ts');
const { relabelMonth, serviceLine, flatLine } = await import('./invoice.ts');
const { freeLinesFromRows } = await import('./validate.ts');

const clientId = repo.saveClient({ name: 'Client R', address: 'Rue 1', phone: '', attention: '', email: '', terms_days: 30, tax_profile_id: 1, archived: 0 });
const projectId = repo.saveProject({ client_id: clientId, name: 'Retainer', role_title: 'Architecte', hourly_rate_cents: 17500, invoice_label: 'Retainer Plan - {month} {year}', archived: 0 });
const nov = { clientId, periodStart: '2026-11-01', periodEnd: '2026-11-30', issueDate: '2026-12-01', extraInfo: '' };
const unbilled = () => repo.unbilledFor(clientId, '2026-11-01', '2026-11-30').projects.reduce((s, u) => s + u.minutes, 0);

test('sans aucun temps : mêmes montants que 2026-029', () => {
  assert.equal(repo.suggestFreeLines(clientId, '2026-11-01').lines[0].description, 'Retainer Plan - November 2026');
  const id = repo.createFreeInvoice({ ...nov, lines: [serviceLine('Retainer Plan - November 2026', 85 * 60, 17500)], coverTime: false });
  const inv = repo.getInvoice(id)!;
  assert.equal(inv.free, 1);
  assert.equal(inv.number, '2026-030');
  assert.equal(inv.total_cents, 1_710_253);
  const next = repo.suggestFreeLines(clientId, '2026-12-01');
  assert.deepEqual(next.lines, [{ description: 'Retainer Plan - December 2026', minutes: 5100, unitPriceCents: 17500 }]);
  repo.discardDraft(id);
});

test('temps laissé à facturer, ou couvert puis libéré', () => {
  repo.setDayMinutes(projectId, '2026-11-10', 600);
  const lines = [flatLine('Forfait', 1_000_000)];
  const a = repo.createFreeInvoice({ ...nov, lines, coverTime: false });
  assert.equal(unbilled(), 600);
  repo.discardDraft(a);
  const b = repo.createFreeInvoice({ ...nov, lines, coverTime: true });
  assert.equal(unbilled(), 0);
  assert.equal(repo.getInvoice(b)!.subtotal_cents, 1_000_000); // les 10 h ne changent pas le montant
  repo.setInvoiceStatus(b, 'issued');
  repo.setInvoiceStatus(b, 'void');
  assert.equal(unbilled(), 600);
});

test('brouillon libre : lignes remplacées et totaux recalculés, figé après émission', async () => {
  const id = repo.createFreeInvoice({ ...nov, lines: [flatLine('Forfait', 100_000)], coverTime: false });
  const patch = { subject: 's', notes: '', issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [] };
  repo.updateDraft(id, { ...patch, freeLines: freeLinesFromRows([{ description: 'Forfait', hours: '', price: '1 000' }, { description: 'Extra', hours: '120', price: '100' }]) });
  const inv = repo.getInvoice(id)!;
  assert.deepEqual(inv.lines.map((l) => [l.flat, l.minutes, l.amountCents]), [[true, 0, 100_000], [false, 7200, 1_200_000]]);
  assert.equal(inv.total_cents, 1_494_675);
  assert.throws(() => repo.updateDraft(id, { ...patch, freeLines: [] }), /au moins une ligne/);
  assert.equal(repo.getInvoice(id)!.lines.length, 2);
  assert.ok((await invoicePdf(inv)).length > 1000);
  repo.setInvoiceStatus(id, 'issued');
  assert.throws(() => repo.updateDraft(id, { ...patch, freeLines: [flatLine('x', 1)] }), /brouillon/);
  // Une facture basée sur le temps garde ses heures
  const t = repo.createDraftInvoice(clientId, '2026-11-01', '2026-11-30', '2026-12-01');
  assert.throws(() => repo.updateDraft(t, { ...patch, freeLines: [flatLine('x', 1)] }), /feuille de temps/);
});

test('saisie : erreurs claires, mois mis à jour', () => {
  assert.throws(() => freeLinesFromRows([{ description: 'A', hours: 'abc', price: '10' }]), /Heures illisibles/);
  assert.throws(() => freeLinesFromRows([{ description: 'A', hours: '', price: '' }]), /Prix illisible/);
  assert.throws(() => freeLinesFromRows([{ description: '', hours: '1', price: '10' }]), /description/);
  assert.equal(relabelMonth('Forfait Août 2026 / August 2026', '2027-02-01'), 'Forfait Février 2027 / February 2027');
  assert.equal(relabelMonth('Projet 2026', '2027-02-01'), 'Projet 2026');
});
