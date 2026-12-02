// Période d'un rapport à partir de l'URL : ?mois=AAAA-MM (défaut : mois courant) ou ?annee=AAAA.
import { monthBounds, monthName, todayLocal } from './dates.ts';

export interface ReportPeriod {
  kind: 'mois' | 'annee';
  key: string; // « 2026-11 » ou « 2026 »
  start: string;
  end: string;
  label: string;
  prev: string; // paramètres d'URL
  next: string;
  other: string; // bascule mois ↔ année
}

export function reportPeriod(params: URLSearchParams, today = todayLocal()): ReportPeriod {
  const a = params.get('annee');
  if (a && /^\d{4}$/.test(a)) {
    const y = parseInt(a, 10);
    return { kind: 'annee', key: a, start: `${y}-01-01`, end: `${y}-12-31`, label: `Année ${y}`, prev: `annee=${y - 1}`, next: `annee=${y + 1}`, other: `mois=${y}-${today.slice(5, 7)}` };
  }
  const m = params.get('mois');
  const key = m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : today.slice(0, 7);
  const y = parseInt(key.slice(0, 4), 10), mo = parseInt(key.slice(5, 7), 10);
  const { start, end } = monthBounds(y, mo);
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  const name = monthName(start, 'fr');
  return { kind: 'mois', key, start, end, label: `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`, prev: `mois=${prev}`, next: `mois=${next}`, other: `annee=${y}` };
}
