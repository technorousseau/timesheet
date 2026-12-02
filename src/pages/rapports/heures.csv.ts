import type { APIRoute } from 'astro';
import { hoursByProject } from '../../lib/repo.ts';
import { reportPeriod } from '../../lib/reportPeriod.ts';

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Rapport « heures par projet » de la période, en CSV (ouvre dans Excel / Numbers).
export const GET: APIRoute = ({ url }) => {
  const p = reportPeriod(url.searchParams);
  const rows = hoursByProject(p.start, p.end).map((r) => [
    r.client_name, r.project_name, r.role_title, r.days, (r.minutes / 60).toFixed(2), (r.billable_minutes / 60).toFixed(2),
    (r.rate_cents / 100).toFixed(2), (r.value_cents / 100).toFixed(2),
  ]);
  const head = ['client', 'projet', 'poste', 'jours', 'heures', 'heures_facturables', 'taux', 'valeur'];
  const body = '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  return new Response(body, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="heures-${p.key}.csv"` },
  });
};
