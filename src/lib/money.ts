// Montants en cents (entiers) partout ; jamais de nombres à virgule pour l'argent.

/** Taux de taxe exprimé en cent-millièmes : 5 % = 5000, 9,975 % = 9975. */
export const RATE_SCALE = 100_000;

export function roundHalfUp(n: number): number {
  return n < 0 ? -Math.round(-n) : Math.round(n);
}

/** Montant d'une taxe sur un sous-total, arrondi au cent. */
export function taxOn(subtotalCents: number, rate: number): number {
  return roundHalfUp((subtotalCents * rate) / RATE_SCALE);
}

/** Montant d'heures (en minutes) à un taux horaire (en cents). */
export function amountForMinutes(minutes: number, hourlyRateCents: number): number {
  return roundHalfUp((minutes * hourlyRateCents) / 60);
}

const fr = new Intl.NumberFormat('fr-CA', { style: 'currency', currency: 'CAD' });
const en = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });

export function formatMoney(cents: number, lang: 'fr' | 'en' = 'fr'): string {
  return (lang === 'en' ? en : fr).format(cents / 100).replace(/ | /g, ' ');
}

/** « 1 234,56 », « 1234.56 », « 1,234.56 $ » → cents. Retourne null si illisible. */
export function parseMoney(input: string | null | undefined): number | null {
  if (input == null) return null;
  let s = String(input).replace(/[\s$  ]/g, '');
  if (s === '') return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null;
  return roundHalfUp(parseFloat(s) * 100);
}

/** Taux saisi en pourcentage (« 9,975 ») → cent-millièmes (9975). */
export function parseRatePercent(input: string | null | undefined): number | null {
  if (input == null) return null;
  const s = String(input).replace(/[\s%]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,3})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 1000);
}

export function formatRatePercent(rate: number): string {
  return (rate / 1000).toLocaleString('fr-CA', { maximumFractionDigits: 3 }) + ' %';
}

/** Heures saisies : « 7,5 », « 7.25 », « 7:30 », « 7h30 » → minutes (arrondies à la minute). */
export function parseHours(input: string | null | undefined): number | null {
  if (input == null) return null;
  const s = String(input).trim().toLowerCase().replace(/\s/g, '');
  if (s === '') return null;
  const hm = s.match(/^(\d{1,2})[:h](\d{1,2})?$/);
  if (hm) {
    const m = hm[2] ? parseInt(hm[2], 10) : 0;
    if (m >= 60) return null;
    return parseInt(hm[1], 10) * 60 + m;
  }
  const dec = s.replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$|^\.\d{1,2}$/.test(dec)) return null;
  return Math.round(parseFloat(dec) * 60);
}

/** Heures d'une ligne de facture : comme parseHours, mais sans limite de 99 h. */
export function parseInvoiceHours(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s/g, '').replace(/h$/, '').replace(',', '.');
  if (/^\d{1,4}(\.\d{1,2})?$/.test(s)) return Math.round(parseFloat(s) * 60);
  return parseHours(input);
}

export function formatHours(minutes: number): string {
  const h = minutes / 60;
  return h.toLocaleString('fr-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
