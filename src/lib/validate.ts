import type { Client, Project } from './repo.ts';
import { getTaxProfile } from './repo.ts';
import { str, int, bool } from './form.ts';
import { parseInvoiceHours, parseMoney } from './money.ts';
import { flatLine, serviceLine, type InvoiceLine } from './invoice.ts';

export function clientFromForm(fd: FormData): Omit<Client, 'id'> | string {
  const name = str(fd, 'name');
  if (!name) return 'Le nom du client est obligatoire.';
  const tax = int(fd, 'tax_profile_id');
  if (!getTaxProfile(tax)) return 'Profil de taxes inconnu.';
  const terms = int(fd, 'terms_days');
  return {
    name,
    address: str(fd, 'address').replace(/\r\n/g, '\n'),
    phone: str(fd, 'phone'),
    attention: str(fd, 'attention'),
    email: str(fd, 'email'),
    terms_days: Math.min(Math.max(terms, 0), 120),
    tax_profile_id: tax,
    archived: bool(fd, 'archived'),
  };
}

export function projectFromForm(fd: FormData, clientId: number): Omit<Project, 'id' | 'client_name'> | string {
  const name = str(fd, 'name');
  if (!name) return 'Le nom du projet est obligatoire.';
  const rate = parseMoney(str(fd, 'rate'));
  if (rate === null || rate < 0) return 'Taux horaire illisible (ex. 175 ou 175,00).';
  return {
    client_id: clientId,
    name,
    role_title: str(fd, 'role_title'),
    hourly_rate_cents: rate,
    invoice_label: str(fd, 'invoice_label'),
    notes: str(fd, 'notes').replace(/\r\n/g, '\n'),
    invoice_info: str(fd, 'invoice_info').replace(/\r\n/g, '\n'),
    archived: bool(fd, 'archived'),
  };
}

export interface FreeRow {
  description: string;
  hours: string;
  price: string;
}

/** Lignes d'une facture libre telles que saisies (rangées vides retirées). */
export function freeRowsFromForm(fd: FormData): FreeRow[] {
  const all = (k: string) => fd.getAll(k).map((v) => String(v).trim());
  const hours = all('l_hours'), prices = all('l_price');
  return all('l_desc')
    .map((description, i) => ({ description, hours: hours[i] ?? '', price: prices[i] ?? '' }))
    .filter((r) => r.description || r.hours || r.price);
}

/** Heures remplies : heures × taux. Heures vides : montant forfaitaire. */
export function freeLinesFromRows(rows: FreeRow[]): InvoiceLine[] {
  return rows.map((r) => {
    if (!r.description) throw new Error('Chaque ligne a besoin d\'une description.');
    const price = parseMoney(r.price);
    if (price === null) throw new Error(`Prix illisible pour « ${r.description} ».`);
    if (!r.hours) return flatLine(r.description, price);
    const minutes = parseInvoiceHours(r.hours);
    if (!minutes) throw new Error(`Heures illisibles pour « ${r.description} » (laisse vide pour un forfait).`);
    return serviceLine(r.description, minutes, price);
  });
}
