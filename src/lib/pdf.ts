// PDF de facture, bilingue sur une seule page (même présentation que les factures Harvest).
// pdfkit est du JavaScript pur : pas de navigateur headless, quelques Mo de RAM.
import PDFDocument from 'pdfkit';
import type { Invoice } from './repo.ts';
import { formatDotted } from './dates.ts';
import { formatRatePercent } from './money.ts';

const usd = (cents: number) =>
  '$' + (cents / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (minutes: number) => (minutes / 60).toFixed(2);

export function invoicePdf(inv: Invoice): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 50, info: { Title: `Facture ${inv.number}`, Author: inv.issuer.name } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const L = 50, R = 562, W = R - L;
    const gray = '#555555';
    const labelCol = L, valueCol = L + 140, rightLabel = 330, rightValue = 410;

    doc.font('Helvetica-Bold').fontSize(18).text('Facture / Invoice', L, 50, { width: W, align: 'right' });

    // Émetteur (à droite)
    let y = 90;
    doc.font('Helvetica').fontSize(9).fillColor(gray).text('De / From', rightLabel, y, { width: 75 });
    doc.fillColor('black').font('Helvetica-Bold').fontSize(10).text(inv.issuer.name, rightValue, y, { width: R - rightValue });
    doc.font('Helvetica').fontSize(10);
    for (const line of inv.issuer.address.split('\n')) doc.text(line, rightValue);
    if (inv.issuer.neq) doc.moveDown(0.6).text(`NEQ : ${inv.issuer.neq}`, rightValue);

    // Bloc facture (gauche) et client (droite)
    y = Math.max(doc.y, 170) + 20;
    const rowL = (label: string, value: string, yy: number) => {
      doc.font('Helvetica').fontSize(9).fillColor(gray).text(label, labelCol, yy, { width: 135 });
      doc.fillColor('black').fontSize(10).text(value, valueCol, yy, { width: rightLabel - valueCol - 10 });
    };
    rowL('Facture / Invoice #', inv.number, y);
    rowL("Date d'émission / Issue Date", formatDotted(inv.issue_date), y + 18);
    rowL("Date d'échéance / Due Date", `${formatDotted(inv.due_date)} (Net ${inv.terms_days})`, y + 36);
    let leftBottom = y + 54;
    if (inv.subject) {
      rowL('Sujet / Subject', inv.subject, leftBottom);
      leftBottom = doc.y + 6;
    }
    if (inv.extra_info) {
      rowL('Infos / Details', inv.extra_info, leftBottom);
      leftBottom = doc.y + 6;
    }

    doc.font('Helvetica').fontSize(9).fillColor(gray).text('Facture pour /\nInvoice For', rightLabel, y, { width: 75 });
    doc.fillColor('black').font('Helvetica-Bold').fontSize(10).text(inv.bill_to.name, rightValue, y, { width: R - rightValue });
    doc.font('Helvetica').fontSize(10);
    for (const line of inv.bill_to.address.split('\n').filter(Boolean)) doc.text(line, rightValue, undefined, { width: R - rightValue });
    if (inv.bill_to.phone) doc.text(`Tel.: ${inv.bill_to.phone}`, rightValue, undefined, { width: R - rightValue });
    if (inv.bill_to.attention) doc.moveDown(0.4).text(`Att: ${inv.bill_to.attention}`, rightValue, undefined, { width: R - rightValue });

    // Tableau des lignes
    y = Math.max(doc.y, leftBottom) + 30;
    const cols = { type: L, desc: L + 80, qty: 350, unit: 410, amount: 480 };
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Item Type', cols.type, y);
    doc.text('Description', cols.desc, y);
    doc.text('Quantity', cols.qty, y, { width: 50, align: 'right' });
    doc.text('Unit Price', cols.unit, y, { width: 62, align: 'right' });
    doc.text('Montant / Amount', cols.amount - 10, y, { width: R - cols.amount + 10, align: 'right' });
    y += 14;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor('#999999').stroke();
    y += 8;
    doc.font('Helvetica').fontSize(10);
    for (const l of inv.lines) {
      const descH = doc.heightOfString(l.description, { width: cols.qty - cols.desc - 10 });
      if (y + descH > 650) {
        doc.addPage();
        y = 50;
      }
      doc.text(l.kind === 'service' ? 'Service' : 'Expense', cols.type, y);
      doc.text(l.description, cols.desc, y, { width: cols.qty - cols.desc - 10 });
      doc.text(l.kind === 'service' && !l.flat ? qty(l.minutes) : '1.00', cols.qty, y, { width: 50, align: 'right' });
      doc.text(usd(l.unitPriceCents), cols.unit, y, { width: 62, align: 'right' });
      doc.text(usd(l.amountCents), cols.amount, y, { width: R - cols.amount, align: 'right' });
      y += Math.max(descH, 12) + 10;
    }
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor('#999999').stroke();

    // Totaux
    y += 14;
    const totalRow = (label: string, value: string, bold = false, sub?: string) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10);
      doc.text(label, 250, y, { width: 220, align: 'right' });
      doc.text(value, cols.amount, y, { width: R - cols.amount, align: 'right' });
      if (sub) {
        doc.font('Helvetica').fontSize(9).fillColor(gray).text(sub, 250, y + 12, { width: 220, align: 'right' }).fillColor('black');
        y += 12;
      }
      y += 18;
    };
    totalRow('Sous-total / Subtotal', usd(inv.subtotal_cents));
    for (const t of inv.taxes) {
      totalRow(`${t.labelFr} / ${t.labelEn}${t.number ? ' # ' + t.number : ''}`, usd(t.amountCents), false, `(${formatRatePercent(t.rate).replace(' %', '%').replace(',', '.')})`);
    }
    y += 4;
    const hours = inv.lines.filter((l) => l.kind === 'service').reduce((s, l) => s + l.minutes, 0) / 60;
    if (hours > 0) doc.font('Helvetica').fontSize(10).text(`Total hours: ${Number.isInteger(hours) ? hours : hours.toFixed(2)}h`, L, y);
    totalRow('Montant Dû / Amount Due', usd(inv.total_cents), true);

    // Notes
    if (inv.notes) {
      y += 24;
      doc.font('Helvetica-Bold').fontSize(10).text('Notes', L, y);
      doc.font('Helvetica').fontSize(9).text(inv.notes, L, y + 16, { width: W });
    }

    doc.end();
  });
}
