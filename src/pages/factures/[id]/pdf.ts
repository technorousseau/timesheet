import type { APIRoute } from 'astro';
import { getInvoice } from '../../../lib/repo.ts';
import { invoicePdf } from '../../../lib/pdf.ts';
import { intParam } from '../../../lib/form.ts';

export const GET: APIRoute = async ({ params }) => {
  const inv = getInvoice(intParam(params.id));
  if (!inv) return new Response('Facture introuvable', { status: 404 });
  const pdf = await invoicePdf(inv);
  const prefix = inv.status === 'draft' ? 'BROUILLON_' : '';
  const filename = `${prefix}Facture_${inv.number}_${inv.issuer.name.replace(/[^\w]+/g, '_').replace(/_+$/, '')}.pdf`;
  return new Response(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'private, no-store' },
  });
};
