import type { APIRoute } from 'astro';
import { getExpense } from '../../../lib/repo.ts';
import { readReceipt } from '../../../lib/receipts.ts';
import { intParam } from '../../../lib/form.ts';

export const GET: APIRoute = async ({ params }) => {
  const e = getExpense(intParam(params.id));
  const r = e?.receipt_file ? await readReceipt(e.receipt_file) : null;
  if (!r) return new Response('Reçu introuvable', { status: 404 });
  const name = (e!.receipt_name || e!.receipt_file!).replace(/[^\w.\- ]/g, '_');
  return new Response(new Uint8Array(r.body), {
    headers: { 'Content-Type': r.type, 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, no-store' },
  });
};
