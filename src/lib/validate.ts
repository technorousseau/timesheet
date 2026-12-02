import type { Client, Project } from './repo.ts';
import { getTaxProfile } from './repo.ts';
import { str, int, bool } from './form.ts';
import { parseMoney } from './money.ts';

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
