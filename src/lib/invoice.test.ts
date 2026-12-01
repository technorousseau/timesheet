import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, serviceLine, expenseLine, nextInvoiceNumber, renderLabel, dueDate, type TaxDef } from './invoice.ts';
import { parseHours, parseMoney, parseRatePercent, formatMoney } from './money.ts';
import { mondayOf, previousMonth, isIsoDate } from './dates.ts';

const QC: TaxDef[] = [
  { code: 'TPS', labelFr: 'TPS', labelEn: 'GST', rate: 5000, number: '831199682 RT0001' },
  { code: 'TVQ', labelFr: 'TVQ', labelEn: 'QST', rate: 9975, number: '1218480914 TQ0001' },
];

test('facture 2026-029 (Garaga) : 85 h × 175 $ = 17 102,53 $', () => {
  const desc = renderLabel('Retainer Plan - {month} {year}', '2026-11-01');
  assert.equal(desc, 'Retainer Plan - November 2026');
  const t = computeTotals([serviceLine(desc, 85 * 60, 17500)], QC);
  assert.equal(t.subtotalCents, 1_487_500);
  assert.equal(t.taxes[0].amountCents, 74_375);
  assert.equal(t.taxes[1].amountCents, 148_378);
  assert.equal(t.totalCents, 1_710_253);
  assert.equal(t.minutes, 85 * 60);
});

test('dépense non taxable : hors de la base de taxes', () => {
  const t = computeTotals(
    [serviceLine('Analyste', 600, 10000), expenseLine('Hébergement', 20000, true), expenseLine('Autres', 5000, false)],
    QC,
  );
  assert.equal(t.subtotalCents, 125_000); // 10 h × 100 $ + 200 $ + 50 $
  assert.equal(t.taxableBaseCents, 120_000);
  assert.equal(t.taxes[0].amountCents, 6_000);
  assert.equal(t.taxes[1].amountCents, 11_970);
  assert.equal(t.totalCents, 142_970);
});

test('heures au quart et arrondi au cent', () => {
  assert.equal(serviceLine('x', 7 * 60 + 15, 13333).amountCents, 96_664); // 7,25 × 133,33 = 966,6425
});

test('numérotation AAAA-NNN, remise à zéro chaque année', () => {
  assert.equal(nextInvoiceNumber(['2026-028', '2026-029', '2025-114'], 2026), '2026-030');
  assert.equal(nextInvoiceNumber(['2026-029'], 2027), '2027-001');
  assert.equal(nextInvoiceNumber([], 2026, 29), '2026-030');
});

test('saisie des heures', () => {
  assert.equal(parseHours('7,5'), 450);
  assert.equal(parseHours('7.25'), 435);
  assert.equal(parseHours('7:30'), 450);
  assert.equal(parseHours('7h'), 420);
  assert.equal(parseHours(''), null);
  assert.equal(parseHours('abc'), null);
  assert.equal(parseHours('7:75'), null);
});

test('saisie des montants et des taux', () => {
  assert.equal(parseMoney('1 234,56'), 123_456);
  assert.equal(parseMoney('1,234.56 $'), 123_456);
  assert.equal(parseMoney('175'), 17_500);
  assert.equal(parseMoney('12,5'), 1_250);
  assert.equal(parseMoney('x'), null);
  assert.equal(parseRatePercent('9,975'), 9975);
  assert.equal(parseRatePercent('5'), 5000);
  assert.equal(formatMoney(1_710_253), '17 102,53 $');
  assert.equal(formatMoney(1_710_253, 'en'), '$17,102.53');
});

test('dates', () => {
  assert.equal(mondayOf('2026-12-06'), '2026-11-30');
  assert.equal(mondayOf('2026-11-30'), '2026-11-30');
  assert.deepEqual(previousMonth('2026-12-01'), { start: '2026-11-01', end: '2026-11-30' });
  assert.deepEqual(previousMonth('2027-01-15'), { start: '2026-12-01', end: '2026-12-31' });
  assert.equal(dueDate('2026-12-01', 30), '2026-12-31');
  assert.equal(isIsoDate('2026-02-30'), false);
});
