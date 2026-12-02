// Rapport mensuel : heures par projet et détail par jour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ts-rapports-'));
process.env.BACKUPS = 'off';
const repo = await import('./repo.ts');
const { reportPeriod } = await import('./reportPeriod.ts');

test('période du rapport', () => {
  const m = reportPeriod(new URLSearchParams('mois=2026-01'));
  assert.deepEqual([m.start, m.end, m.label, m.prev, m.next], ['2026-01-01', '2026-01-31', 'Janvier 2026', 'mois=2025-12', 'mois=2026-02']);
  const y = reportPeriod(new URLSearchParams('annee=2025'));
  assert.deepEqual([y.start, y.end, y.prev], ['2025-01-01', '2025-12-31', 'annee=2024']);
  assert.equal(reportPeriod(new URLSearchParams('mois=n/a'), '2026-12-02').key, '2026-12');
});

test('heures par projet sur un mois', () => {
  const c = repo.saveClient({ name: 'Client A', address: '', phone: '', attention: '', email: '', terms_days: 30, tax_profile_id: 1, archived: 0 });
  const p1 = repo.saveProject({ client_id: c, name: 'Mandat 1', role_title: 'Architecte', hourly_rate_cents: 17500, invoice_label: '', archived: 0 });
  const p2 = repo.saveProject({ client_id: c, name: 'Mandat 2', role_title: '', hourly_rate_cents: 10000, invoice_label: '', archived: 0 });
  repo.setDayMinutes(p1, '2026-11-02', 300, 'Atelier');
  repo.setDayMinutes(p1, '2026-11-03', 90);
  repo.setDayMinutes(p2, '2026-11-03', 60, 'Appel');
  repo.setDayMinutes(p2, '2026-12-01', 120); // hors période
  const rows = repo.hoursByProject('2026-11-01', '2026-11-30');
  assert.deepEqual(rows.map((r) => [r.project_name, r.minutes, r.days, r.value_cents]), [['Mandat 1', 390, 2, 113_750], ['Mandat 2', 60, 1, 10_000]]);
  const days = repo.dailyActivity('2026-11-01', '2026-11-30');
  assert.deepEqual(days.map((d) => [d.date, d.project_name, d.minutes, d.notes]), [
    ['2026-11-02', 'Mandat 1', 300, 'Atelier'],
    ['2026-11-03', 'Mandat 1', 90, ''],
    ['2026-11-03', 'Mandat 2', 60, 'Appel'],
  ]);
});
