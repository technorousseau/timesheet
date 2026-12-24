// Calculs de facture : fonctions pures, testées (voir invoice.test.ts).
import { amountForMinutes, taxOn } from './money.ts';
import { monthName } from './dates.ts';

export type LineKind = 'service' | 'expense';

export interface InvoiceLine {
  kind: LineKind;
  description: string;
  /** Service : minutes facturées. Dépense : 0. */
  minutes: number;
  /** Service : taux horaire. Dépense : montant. En cents. */
  unitPriceCents: number;
  amountCents: number;
  taxable: boolean;
  /** Service à montant forfaitaire : quantité 1, aucune heure. */
  flat?: boolean;
}

export interface TaxDef {
  code: string; // TPS, TVQ, TVH…
  labelFr: string;
  labelEn: string;
  rate: number; // cent-millièmes (voir RATE_SCALE)
  number?: string; // numéro d'inscription affiché sur la facture
}

export interface TaxLine extends TaxDef {
  amountCents: number;
}

export interface Totals {
  subtotalCents: number;
  taxableBaseCents: number;
  taxes: TaxLine[];
  totalCents: number;
  minutes: number;
}

export function serviceLine(description: string, minutes: number, hourlyRateCents: number): InvoiceLine {
  return {
    kind: 'service',
    description,
    minutes,
    unitPriceCents: hourlyRateCents,
    amountCents: amountForMinutes(minutes, hourlyRateCents),
    taxable: true,
  };
}

/** Service à montant fixe (forfait, retainer sans heures). */
export function flatLine(description: string, amountCents: number): InvoiceLine {
  return { kind: 'service', description, minutes: 0, unitPriceCents: amountCents, amountCents, taxable: true, flat: true };
}

export function expenseLine(description: string, amountCents: number, taxable: boolean): InvoiceLine {
  return { kind: 'expense', description, minutes: 0, unitPriceCents: amountCents, amountCents, taxable };
}

/** Chaque taxe s'applique au sous-total taxable et s'arrondit au cent séparément (comme Harvest). */
export function computeTotals(lines: InvoiceLine[], taxDefs: TaxDef[]): Totals {
  const subtotalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const taxableBaseCents = lines.filter((l) => l.taxable).reduce((s, l) => s + l.amountCents, 0);
  const taxes = taxDefs.map((t) => ({ ...t, amountCents: taxOn(taxableBaseCents, t.rate) }));
  const totalCents = subtotalCents + taxes.reduce((s, t) => s + t.amountCents, 0);
  const minutes = lines.filter((l) => l.kind === 'service').reduce((s, l) => s + l.minutes, 0);
  return { subtotalCents, taxableBaseCents, taxes, totalCents, minutes };
}

/** Numéro suivant au format AAAA-NNN, remis à 001 chaque année. */
export function nextInvoiceNumber(existing: string[], year: number, floor = 0): string {
  let max = floor;
  for (const n of existing) {
    const m = n.match(/^(\d{4})-(\d+)$/);
    if (m && parseInt(m[1], 10) === year) max = Math.max(max, parseInt(m[2], 10));
  }
  return `${year}-${String(max + 1).padStart(3, '0')}`;
}

/**
 * Libellé de ligne avec gabarit. Jetons : {mois} {month} {annee} {year} {projet} {poste}.
 * Ex. « Retainer Plan - {month} {year} » → « Retainer Plan - November 2026 ».
 */
export function renderLabel(template: string, periodStart: string, vars: { project?: string; role?: string } = {}): string {
  return template
    .replaceAll('{mois}', monthName(periodStart, 'fr'))
    .replaceAll('{month}', monthName(periodStart, 'en'))
    .replaceAll('{annee}', periodStart.slice(0, 4))
    .replaceAll('{year}', periodStart.slice(0, 4))
    .replaceAll('{projet}', vars.project ?? '')
    .replaceAll('{poste}', vars.role ?? '')
    .trim();
}

/** Met à jour « November 2026 » ou « novembre 2026 » dans un libellé repris d'une facture précédente. */
export function relabelMonth(description: string, periodStart: string): string {
  let out = description;
  for (const lang of ['en', 'fr'] as const) {
    const names = Array.from({ length: 12 }, (_, i) => monthName(`2000-${String(i + 1).padStart(2, '0')}-01`, lang)).join('|');
    out = out.replace(new RegExp(`(?<!\\p{L})(${names})\\s+\\d{4}(?!\\d)`, lang === 'en' ? 'gu' : 'giu'), (_m, name: string) => {
      const month = monthName(periodStart, lang);
      const cased = name[0] === name[0].toUpperCase() ? month[0].toUpperCase() + month.slice(1) : month;
      return `${cased} ${periodStart.slice(0, 4)}`;
    });
  }
  return out;
}

export function dueDate(issueIso: string, termsDays: number): string {
  const d = new Date(issueIso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + termsDays);
  return d.toISOString().slice(0, 10);
}
