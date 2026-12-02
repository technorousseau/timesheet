// Infos complémentaires : reprises du projet sur le brouillon, modifiables, imprimées sous le sujet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ts-infos-'));
process.env.BACKUPS = 'off';
const repo = await import('./repo.ts');
const { invoicePdf } = await import('./pdf.ts');

test('infos complémentaires du projet → brouillon → PDF', async () => {
  const c = repo.saveClient({ name: 'Client B', address: 'Rue 2', phone: '', attention: '', email: '', terms_days: 30, tax_profile_id: 1, archived: 0 });
  const p = repo.saveProject({ client_id: c, name: 'Mandat', role_title: 'Spécialiste', hourly_rate_cents: 13400, invoice_label: '', notes: 'Contrat CNTR-1', invoice_info: 'Bon de commande : PO-123', archived: 0 });
  assert.equal(repo.getProject(p)!.notes, 'Contrat CNTR-1');
  repo.setDayMinutes(p, '2026-11-10', 120);
  const id = repo.createDraftInvoice(c, '2026-11-01', '2026-11-30', '2026-12-01');
  let inv = repo.getInvoice(id)!;
  assert.equal(inv.extra_info, 'Bon de commande : PO-123');

  repo.updateDraft(id, { subject: inv.subject, extraInfo: 'PO-123\nContrat CNTR-1', notes: inv.notes, issueDate: inv.issue_date, dueDate: inv.due_date, lines: [] });
  inv = repo.getInvoice(id)!;
  assert.equal(inv.extra_info, 'PO-123\nContrat CNTR-1');
  const pdf = await invoicePdf(inv);
  assert.ok(pdf.length > 1000);
});
