// Importe l'historique Harvest dans la base.
//
// Sur le serveur (lit directement l'API Harvest ; rien n'est écrit sans --appliquer) :
//   docker compose exec -e HARVEST_TOKEN=… -e HARVEST_ACCOUNT_ID=… timesheet node scripts/import-harvest.ts
//   docker compose exec -e HARVEST_TOKEN=… -e HARVEST_ACCOUNT_ID=… timesheet node scripts/import-harvest.ts --appliquer
// À partir d'un export JSON déjà téléchargé (clients.json, projects.json, time_entries.json, expenses.json, invoices.json) :
//   node scripts/import-harvest.ts --dossier ./export/json [--appliquer]
// Options :
//   --payees-avant AAAA-MM-JJ  factures émises avant cette date marquées payées (défaut : 1er jour du mois d'il y a 2 mois)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { importHarvest, type HarvestData } from '../src/lib/harvestImport.ts';
import { formatHours, formatMoney } from '../src/lib/money.ts';

const { values } = parseArgs({
  options: {
    dossier: { type: 'string' },
    appliquer: { type: 'boolean', default: false },
    'payees-avant': { type: 'string' },
  },
});

function defaultPaidBefore(): string {
  const d = new Date();
  const first = new Date(d.getFullYear(), d.getMonth() - 2, 1);
  return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-01`;
}
const paidBefore = values['payees-avant'] ?? defaultPaidBefore();
if (!/^\d{4}-\d{2}-\d{2}$/.test(paidBefore)) {
  console.error('--payees-avant doit être une date AAAA-MM-JJ');
  process.exit(1);
}

const KINDS = ['clients', 'projects', 'time_entries', 'expenses', 'invoices'] as const;

async function fromApi(): Promise<HarvestData> {
  const token = process.env.HARVEST_TOKEN;
  const account = process.env.HARVEST_ACCOUNT_ID;
  if (!token || !account) {
    console.error('Il faut HARVEST_TOKEN et HARVEST_ACCOUNT_ID (ou --dossier).');
    process.exit(1);
  }
  const headers = { Authorization: `Bearer ${token}`, 'Harvest-Account-Id': account, 'User-Agent': 'timesheet-import' };
  const out: Record<string, unknown[]> = {};
  for (const kind of KINDS) {
    out[kind] = [];
    let url: string | null = `https://api.harvestapp.com/v2/${kind}?per_page=2000`;
    while (url) {
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`Harvest ${kind} : HTTP ${res.status} ${await res.text()}`);
      const page = (await res.json()) as Record<string, unknown> & { links: { next: string | null } };
      out[kind].push(...(page[kind] as unknown[]));
      url = page.links?.next ?? null;
    }
    console.log(`Harvest : ${out[kind].length} ${kind}`);
  }
  return out as unknown as HarvestData;
}

function fromDir(dir: string): HarvestData {
  const out: Record<string, unknown> = {};
  for (const kind of KINDS) out[kind] = JSON.parse(readFileSync(join(dir, `${kind}.json`), 'utf8'));
  return out as unknown as HarvestData;
}

const data = values.dossier ? fromDir(values.dossier) : await fromApi();
const r = importHarvest(data, { paidBefore, apply: values.appliquer });

console.log(`\n${values.appliquer ? 'IMPORT EFFECTUÉ' : 'SIMULATION (rien n’est écrit ; ajoute --appliquer pour importer)'}\n`);
console.log(`Clients  : ${r.created.clients} créés, ${r.matched.clients} déjà présents (associés par nom)`);
console.log(`Projets  : ${r.created.projects} créés, ${r.matched.projects} déjà présents (associés par nom)`);
console.log(`Factures : ${r.created.invoices} créées (${r.invoices.paid} payées, ${r.invoices.issued.length} émises : ${r.invoices.issued.join(', ') || 'aucune'})`);
for (const [y, v] of Object.entries(r.invoices.byYear).sort()) console.log(`  ${y} : ${v.count} factures, ${formatMoney(v.totalCents)}`);
console.log(`  Total avant taxes ${formatMoney(r.invoices.subtotalCents)}, taxes ${formatMoney(r.invoices.taxCents)}, total ${formatMoney(r.invoices.totalCents)}`);
if (r.skipped.invoices.length) console.log(`  Ignorées (numéro déjà utilisé dans l'app) : ${r.skipped.invoices.join(', ')}`);
console.log(`Temps    : ${r.created.time} entrées (${r.time.linked} liées à une facture, ${r.time.billedExternally} déjà facturées hors app, ${r.time.unbilled} à facturer)`);
for (const [c, m] of Object.entries(r.time.unbilledByClient)) console.log(`  À facturer — ${c} : ${formatHours(m)} h`);
console.log(`Dépenses : ${r.created.expenses} créées`);
if (r.skipped.time || r.skipped.expenses) console.log(`Déjà importés ou ignorés : ${r.skipped.time} temps, ${r.skipped.expenses} dépenses`);
for (const w of r.warnings) console.log(`⚠ ${w}`);
process.exit(0);
