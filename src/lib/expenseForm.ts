import { EXPENSE_CATEGORIES, getProject, type Expense, type ExpenseCategory } from './repo.ts';
import { str, int, bool } from './form.ts';
import { parseMoney } from './money.ts';
import { isIsoDate } from './dates.ts';

export function expenseFromForm(fd: FormData): Omit<Expense, 'id' | 'invoice_id' | 'receipt_file' | 'receipt_name'> | string {
  const date = str(fd, 'date');
  if (!isIsoDate(date)) return 'Date invalide.';
  const project_id = int(fd, 'project_id');
  if (!getProject(project_id)) return 'Projet inconnu.';
  const category = str(fd, 'category') as ExpenseCategory;
  if (!(category in EXPENSE_CATEGORIES)) return 'Catégorie inconnue.';
  const amount = parseMoney(str(fd, 'amount'));
  if (amount === null || amount < 0) return 'Montant illisible (ex. 125,40).';
  const taxRaw = str(fd, 'tax_paid');
  const tax = taxRaw ? parseMoney(taxRaw) : 0;
  if (tax === null || tax < 0) return 'Taxes payées illisibles.';
  return {
    project_id,
    date,
    category,
    description: str(fd, 'description'),
    amount_cents: amount,
    tax_paid_cents: tax,
    billable: bool(fd, 'billable'),
    taxable: bool(fd, 'taxable'),
  };
}
