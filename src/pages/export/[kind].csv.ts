import type { APIRoute } from 'astro';
import { getDb } from '../../lib/db.ts';

// Exports CSV complets : tes données ne sont jamais prises en otage.
const QUERIES: Record<string, string> = {
  temps: `SELECT t.date, c.name AS client, p.name AS projet, p.role_title AS poste, round(t.minutes / 60.0, 2) AS heures,
            round(p.hourly_rate_cents / 100.0, 2) AS taux, t.notes, t.billable AS facturable, i.number AS facture
          FROM time_entries t JOIN projects p ON p.id = t.project_id JOIN clients c ON c.id = p.client_id
          LEFT JOIN invoices i ON i.id = t.invoice_id ORDER BY t.date, c.name, p.name`,
  depenses: `SELECT e.date, c.name AS client, p.name AS projet, e.category AS categorie, e.description,
               round(e.amount_cents / 100.0, 2) AS montant, round(e.tax_paid_cents / 100.0, 2) AS taxes_payees,
               e.billable AS refacturable, e.taxable AS taxable, e.receipt_name AS recu, i.number AS facture
             FROM expenses e JOIN projects p ON p.id = e.project_id JOIN clients c ON c.id = p.client_id
             LEFT JOIN invoices i ON i.id = e.invoice_id ORDER BY e.date`,
  factures: `SELECT i.number AS numero, c.name AS client, i.status AS statut, i.issue_date AS emise, i.due_date AS echeance,
               i.paid_date AS payee, i.period_start AS du, i.period_end AS au, round(i.subtotal_cents / 100.0, 2) AS sous_total,
               i.taxes AS taxes_json, round(i.total_cents / 100.0, 2) AS total
             FROM invoices i JOIN clients c ON c.id = i.client_id ORDER BY i.issue_date, i.number`,
};

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const GET: APIRoute = ({ params }) => {
  const sql = QUERIES[params.kind ?? ''];
  if (!sql) return new Response('Export inconnu', { status: 404 });
  const rows = getDb().prepare(sql).all() as Record<string, unknown>[];
  const cols = rows[0] ? Object.keys(rows[0]) : [];
  const body = '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
  return new Response(body, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${params.kind}.csv"` },
  });
};
