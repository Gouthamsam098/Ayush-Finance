import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { StatementModel, StatementScheduleRow } from './statementModel';
import { STMT } from './statementTheme';
import { fmtDate, inr } from '@/lib/format';

const PAGE1_ROWS = 18;
const MARGIN = 48;
const PAGE_W = 595.28;
const CONTENT_W = PAGE_W - MARGIN * 2;

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

const C = {
  navy: hexRgb(STMT.navy),
  teal: hexRgb(STMT.teal),
  tealBg: hexRgb(STMT.tealBg),
  ink: hexRgb(STMT.ink),
  mute: hexRgb(STMT.mute),
  line: hexRgb(STMT.line),
  soft: hexRgb(STMT.soft),
  green: hexRgb(STMT.green),
  greenBg: hexRgb(STMT.greenBg),
  white: [255, 255, 255] as [number, number, number],
};

function rs(val: string): string {
  return val.replace(/₹/g, 'Rs.');
}

function statusLabel(status: StatementScheduleRow['status']): string {
  if (status === 'paid' || status === 'settled') return status === 'settled' ? 'SETTLED' : 'PAID';
  if (status === 'next') return 'NEXT DUE';
  return 'UPCOMING';
}

function drawFooter(doc: jsPDF, model: StatementModel, page: number, total: number) {
  const h = doc.internal.pageSize.getHeight();
  doc.setDrawColor(...C.line);
  doc.setLineWidth(0.5);
  doc.line(MARGIN, h - 36, PAGE_W - MARGIN, h - 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...C.mute);
  doc.text(`${model.companyName} · Confidential`, MARGIN, h - 22);
  doc.text(`${model.loanNumber} · Page ${page} of ${total}`, PAGE_W - MARGIN, h - 22, { align: 'right' });
}

function drawHeader(doc: jsPDF, y: number, model: StatementModel, compact?: boolean): number {
  const letter = model.companyName.trim().charAt(0).toUpperCase() || 'A';
  doc.setFillColor(...C.navy);
  doc.roundedRect(MARGIN, y, 28, 28, 5, 5, 'F');
  doc.setFillColor(...C.teal);
  doc.circle(MARGIN + 22, y + 22, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...C.white);
  doc.text(letter, MARGIN + 14, y + 18, { align: 'center' });

  doc.setTextColor(...C.navy);
  doc.setFontSize(11);
  doc.text(model.companyName, MARGIN + 36, y + 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...C.mute);
  const sub = compact ? `${model.borrower} · ${model.loanNumber}` : model.companySubtitle;
  doc.text(sub, MARGIN + 36, y + 22, { maxWidth: 240 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...C.navy);
  doc.text(model.documentTitle, PAGE_W - MARGIN, y + 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...C.mute);
  const docSub = compact
    ? 'Repayment schedule (continued)'
    : `${model.loanTypeLabel} · Generated ${model.generatedAt}`;
  doc.text(docSub, PAGE_W - MARGIN, y + 22, { align: 'right', maxWidth: 200 });

  doc.setDrawColor(...C.navy);
  doc.setLineWidth(1.2);
  doc.line(MARGIN, y + 36, PAGE_W - MARGIN, y + 36);
  return y + 44;
}

function kvBlock(
  doc: jsPDF,
  y: number,
  entries: [string, string][],
  x: number,
  w: number,
): number {
  const colW = w / 3;
  entries.forEach(([label, value], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const cx = x + col * colW;
    const cy = y + row * 28;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...C.mute);
    doc.text(label.toUpperCase(), cx, cy);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...C.ink);
    doc.text(rs(value), cx, cy + 10, { maxWidth: colW - 4 });
  });
  return y + Math.ceil(entries.length / 3) * 28;
}

type TableCell = string | { content: string; colSpan: number; styles: Record<string, unknown> };

function scheduleTableBody(rows: StatementScheduleRow[]): TableCell[][] {
  const body: TableCell[][] = [];
  let prevYear: number | null = null;
  for (const { row, status, paidOn, year } of rows) {
    if (year !== prevYear) {
      body.push([{
        content: String(year),
        colSpan: 8,
        styles: { fillColor: C.white, textColor: C.teal, fontStyle: 'bold', fontSize: 7 },
      }]);
      prevYear = year;
    }
    const dueCell = paidOn && (status === 'paid' || status === 'settled')
      ? `${fmtDate(row.dueDate)}\nPaid ${fmtDate(paidOn)}`
      : fmtDate(row.dueDate);
    body.push([
      String(row.sn),
      dueCell,
      rs(inr(row.opening)),
      rs(inr(row.instalment)),
      rs(inr(row.principal)),
      rs(inr(row.interest)),
      rs(inr(row.closing)),
      statusLabel(status),
    ]);
  }
  return body;
}

export function buildStatementPDF(model: StatementModel): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const page1 = model.schedule.slice(0, PAGE1_ROWS);
  const page2 = model.schedule.slice(PAGE1_ROWS);
  const totalPages = model.schedule.length > 0 ? 2 : 1;

  let y = drawHeader(doc, 44, model);

  doc.setFillColor(...C.soft);
  doc.roundedRect(MARGIN, y, CONTENT_W, 72, 6, 6, 'F');
  const leftEntries: [string, string][] = [
    ['Borrower', model.borrower],
    ['Mobile', model.mobileMasked],
    ['Loan Ref.', model.loanNumber],
    ['Loan Amount', inr(model.loanAmount)],
    [model.instalmentLabel, inr(model.instalmentAmount)],
    ['Disbursed On', model.disbursedOn],
  ];
  const rightEntries: [string, string][] = [
    ['Loan Type', model.loanTypeLabel],
    ['Tenure', model.tenureLabel],
    ['Frequency', model.frequency],
    ['Interest', model.interestRateLabel],
    ['First due', model.firstDue],
    ['Last due', model.lastDue],
  ];
  kvBlock(doc, y + 12, leftEntries, MARGIN + 12, CONTENT_W * 0.48);
  doc.setDrawColor(...C.line);
  doc.line(MARGIN + CONTENT_W * 0.52, y + 8, MARGIN + CONTENT_W * 0.52, y + 64);
  kvBlock(doc, y + 12, rightEntries, MARGIN + CONTENT_W * 0.54, CONTENT_W * 0.44);
  y += 84;

  if (model.schedule.length === 0) {
    drawFooter(doc, model, 1, 1);
    return doc;
  }

  const heroW = CONTENT_W * 0.38;
  const cardW = (CONTENT_W - heroW - 16) / 3;
  doc.setFillColor(...C.navy);
  doc.roundedRect(MARGIN, y, heroW, 52, 8, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(159, 179, 204);
  doc.text(`Next · Instalment ${model.nextOfTotal}`, MARGIN + 10, y + 14);
  doc.setFontSize(18);
  doc.setTextColor(...C.white);
  doc.text(rs(inr(model.nextAmount)), MARGIN + 10, y + 32);
  doc.setFontSize(8);
  doc.setTextColor(213, 224, 238);
  const dueTxt = model.nextDueInDays != null && model.nextDueInDays < 0
    ? `Overdue · due ${model.nextDueDate}`
    : `Due on ${model.nextDueDate}`;
  doc.text(dueTxt, MARGIN + 10, y + 44, { maxWidth: heroW - 16 });

  const cards = [
    ['Outstanding', inr(model.outstanding), 'Balance remaining'],
    ['Total Interest', inr(model.totalInterest), 'Of principal'],
    ['Total Payable', inr(model.totalPayable), 'Principal + interest'],
  ] as const;
  cards.forEach(([label, val, sub], i) => {
    const cx = MARGIN + heroW + 8 + i * (cardW + 4);
    doc.setDrawColor(...C.line);
    doc.setFillColor(...C.white);
    doc.roundedRect(cx, y, cardW, 52, 8, 8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...C.mute);
    doc.text(label.toUpperCase(), cx + 8, y + 14);
    doc.setFontSize(12);
    doc.setTextColor(...C.navy);
    doc.text(rs(val), cx + 8, y + 30);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(sub, cx + 8, y + 42, { maxWidth: cardW - 12 });
  });
  y += 60;

  const pct = model.progressTotal > 0 ? model.progressPaid / model.progressTotal : 0;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...C.mute);
  doc.text(
    `${model.progressPaid} of ${model.progressTotal} instalments paid · ${rs(inr(model.progressReceived))} received`,
    MARGIN, y,
  );
  doc.text(
    `${model.progressPrincipalPct}% of principal repaid`,
    PAGE_W - MARGIN, y, { align: 'right' },
  );
  y += 10;
  doc.setFillColor(233, 237, 242);
  doc.roundedRect(MARGIN, y, CONTENT_W, 6, 3, 3, 'F');
  if (pct > 0) {
    doc.setFillColor(...C.teal);
    doc.roundedRect(MARGIN, y, Math.max(4, CONTENT_W * pct), 6, 3, 3, 'F');
  }
  y += 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...C.navy);
  doc.text('Repayment Schedule', MARGIN, y);
  y += 8;

  const head = ['#', 'Due Date', 'Opening', model.tableInstalmentHeader, 'Principal', 'Interest', 'Closing', 'Status'];

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 44 },
    head: [head],
    body: scheduleTableBody(page1) as string[][],
    foot: page2.length === 0
      ? [['', 'TOTAL', '', rs(inr(model.totals.instalment)), rs(inr(model.totals.principal)), rs(inr(model.totals.interest)), '', '']]
      : undefined,
    theme: 'plain',
    styles: { fontSize: 7.5, cellPadding: 4, textColor: C.ink, lineColor: [238, 241, 245], lineWidth: 0.4 },
    headStyles: { fillColor: C.navy, textColor: C.white, fontStyle: 'bold', fontSize: 7 },
    columnStyles: {
      0: { halign: 'center' },
      1: { halign: 'left' },
      7: { halign: 'center', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const status = String(data.row.cells[7]?.raw ?? '');
      if (status === 'NEXT DUE') {
        data.cell.styles.fillColor = C.tealBg;
        data.cell.styles.fontStyle = 'bold';
      }
      if (status === 'PAID' || status === 'SETTLED') {
        data.cell.styles.textColor = [138, 147, 160];
      }
    },
    footStyles: page2.length === 0 ? { fillColor: C.white, textColor: C.navy, fontStyle: 'bold', fontSize: 8 } : undefined,
    didDrawPage: () => drawFooter(doc, model, 1, totalPages),
  });

  doc.addPage();
  y = drawHeader(doc, 44, model, true) + 10;

  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 120 },
    head: page2.length > 0 ? [head] : undefined,
    body: page2.length > 0 ? (scheduleTableBody(page2) as string[][]) : [],
    showHead: page2.length > 0 ? 'everyPage' : 'never',
    foot: [['', 'TOTAL', '', rs(inr(model.totals.instalment)), rs(inr(model.totals.principal)), rs(inr(model.totals.interest)), '', '']],
    theme: 'plain',
    styles: { fontSize: 7.5, cellPadding: 4, textColor: C.ink },
    headStyles: { fillColor: C.navy, textColor: C.white, fontStyle: 'bold', fontSize: 7 },
    footStyles: { fillColor: C.white, textColor: C.navy, fontStyle: 'bold', fontSize: 8 },
    columnStyles: { 0: { halign: 'center' }, 1: { halign: 'left' }, 7: { halign: 'center' } },
    didDrawPage: () => drawFooter(doc, model, 2, totalPages),
  });
  // @ts-expect-error jspdf-autotable runtime
  y = doc.lastAutoTable.finalY + 16;

  const boxH = 88;
  const half = (CONTENT_W - 12) / 2;
  doc.setDrawColor(...C.line);
  doc.roundedRect(MARGIN, y, half, boxH, 8, 8, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...C.navy);
  doc.text('How to pay', MARGIN + 10, y + 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...C.mute);
  const payLines: [string, string][] = [
    ['UPI ID', model.pay.upiId],
    ['Account No.', model.pay.accountNo],
    ['IFSC', model.pay.ifsc],
    ['Account Name', model.pay.payeeName],
  ];
  payLines.forEach(([k, v], i) => {
    const py = y + 28 + i * 12;
    doc.text(k, MARGIN + 10, py);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...C.ink);
    doc.text(v, MARGIN + 70, py);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...C.mute);
  });

  doc.roundedRect(MARGIN + half + 12, y, half, boxH, 8, 8, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...C.navy);
  doc.text('Principal vs interest', MARGIN + half + 22, y + 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...C.ink);
  doc.text(`Principal ${rs(inr(model.loanAmount))} (${model.principalPct}%)`, MARGIN + half + 22, y + 36);
  doc.text(`Interest ${rs(inr(model.totalInterest))} (${model.interestPct}%)`, MARGIN + half + 22, y + 50);

  y += boxH + 12;
  doc.roundedRect(MARGIN, y, CONTENT_W, 56, 8, 8, 'S');
  doc.setFont('helvetica', 'bold');
  doc.text('Notes', MARGIN + 10, y + 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  model.notes.slice(0, 4).forEach((note, i) => {
    doc.text(`• ${note}`, MARGIN + 12, y + 26 + i * 10, { maxWidth: CONTENT_W - 20 });
  });

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(...C.mute);
  doc.text('This is a computer-generated statement and does not require a signature.', PAGE_W / 2, y + 70, { align: 'center' });

  return doc;
}