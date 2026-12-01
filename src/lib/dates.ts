// Dates civiles en texte ISO (AAAA-MM-JJ), sans fuseau : une date de feuille de temps n'a pas d'heure.

export function isIsoDate(s: string | null | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Lundi de la semaine qui contient cette date. */
export function mondayOf(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7; // 0 = lundi
  return addDays(iso, -dow);
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Aujourd'hui à Montréal. */
export function todayLocal(tz = 'America/Toronto'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function monthBounds(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
  return { start, end: addDays(next, -1) };
}

export function previousMonth(iso: string): { start: string; end: string } {
  const y = parseInt(iso.slice(0, 4), 10);
  const m = parseInt(iso.slice(5, 7), 10);
  return m === 1 ? monthBounds(y - 1, 12) : monthBounds(y, m - 1);
}

const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function monthName(iso: string, lang: 'fr' | 'en'): string {
  const m = parseInt(iso.slice(5, 7), 10);
  return (lang === 'en' ? MONTHS_EN : MONTHS_FR).at(m - 1) ?? '';
}

/** 2026-12-01 → « 01.12.2026 » (format des factures Harvest). */
export function formatDotted(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

const DAYS_FR = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
export function shortDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return `${DAYS_FR.at((d.getUTCDay() + 6) % 7)} ${parseInt(iso.slice(8, 10), 10)}`;
}

export function formatLong(iso: string): string {
  return `${parseInt(iso.slice(8, 10), 10)} ${monthName(iso, 'fr')} ${iso.slice(0, 4)}`;
}
