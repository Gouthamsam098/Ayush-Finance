import type jsPDF from 'jspdf';
import { BRAND_BLUE } from '@/components/BrandLogo';
import { STMT, STATEMENT_COMPANY, companySubtitle } from './statementTheme';
import { drawPdfBrandMark, PDF_MARK_SIZE_PT } from './pdfBrandMark';

export const PDF_MARGIN = 48;

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** Brand palette for PDF chrome (matches {@link BrandLogo} / AF mark). */
export const PDF_BRAND_RGB = {
  blue: hexRgb(BRAND_BLUE),
  cyan: hexRgb('#0AA8F8'),
};

/** RGB twins of {@link STMT} for jsPDF fills and text. */
export const STMT_RGB = {
  navy: PDF_BRAND_RGB.blue,
  brandBlue: PDF_BRAND_RGB.blue,
  teal: hexRgb(STMT.teal),
  tealBg: hexRgb(STMT.tealBg),
  ink: hexRgb(STMT.ink),
  mute: hexRgb(STMT.mute),
  line: hexRgb(STMT.line),
  soft: hexRgb(STMT.soft),
  green: hexRgb(STMT.green),
  greenBg: hexRgb(STMT.greenBg),
  white: [255, 255, 255] as [number, number, number],
  hair: [238, 241, 245] as [number, number, number],
};

export function pdfContentWidth(doc: jsPDF): number {
  return doc.internal.pageSize.getWidth() - PDF_MARGIN * 2;
}

export function rs(val: string): string {
  return val.replace(/₹/g, 'Rs.');
}

export interface BrandHeaderOptions {
  documentTitle: string;
  /** Right column, under the document title (e.g. period · record count). */
  documentMeta: string;
  /** Left column under company name; defaults to {@link companySubtitle}. */
  companyMeta?: string;
  /** Continuation pages — narrower subtitle lines. */
  compact?: boolean;
}

/** Header band shared by loan statements and portfolio report PDFs. */
export function drawPdfBrandHeader(doc: jsPDF, y: number, opts: BrandHeaderOptions): number {
  const pageW = doc.internal.pageSize.getWidth();
  drawPdfBrandMark(doc, PDF_MARGIN, y, PDF_MARK_SIZE_PT);

  doc.setTextColor(...PDF_BRAND_RGB.blue);
  doc.setFontSize(11);
  doc.text(STATEMENT_COMPANY.legalName, PDF_MARGIN + PDF_MARK_SIZE_PT + 8, y + 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...STMT_RGB.mute);
  const leftSub = opts.companyMeta ?? (opts.compact ? opts.documentMeta : companySubtitle());
  doc.text(leftSub, PDF_MARGIN + PDF_MARK_SIZE_PT + 8, y + 22, { maxWidth: 240 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...PDF_BRAND_RGB.blue);
  doc.text(opts.documentTitle, pageW - PDF_MARGIN, y + 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...STMT_RGB.mute);
  doc.text(opts.documentMeta, pageW - PDF_MARGIN, y + 22, { align: 'right', maxWidth: 280 });

  doc.setDrawColor(...PDF_BRAND_RGB.blue);
  doc.setLineWidth(1.2);
  doc.line(PDF_MARGIN, y + 36, pageW - PDF_MARGIN, y + 36);
  return y + 44;
}

export function drawPdfBrandFooter(doc: jsPDF, refRight: string, pageLabel?: string): void {
  const pageW = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  doc.setDrawColor(...STMT_RGB.line);
  doc.setLineWidth(0.5);
  doc.line(PDF_MARGIN, h - 36, pageW - PDF_MARGIN, h - 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...STMT_RGB.mute);
  doc.text(`${STATEMENT_COMPANY.legalName} · Confidential`, PDF_MARGIN, h - 22);
  const right = pageLabel ?? `${refRight} · Page ${doc.getNumberOfPages()}`;
  doc.text(right, pageW - PDF_MARGIN, h - 22, { align: 'right' });
}

/** KPI strip — same card chrome as the on-screen / statement PDF figures. */
export function drawPdfKpiCards(
  doc: jsPDF,
  y: number,
  items: { label: string; value: string }[],
): number {
  const contentW = pdfContentWidth(doc);
  const n = Math.max(1, Math.min(items.length, 4));
  const gap = 8;
  const cardW = (contentW - gap * (n - 1)) / n;
  const cardH = 52;

  items.slice(0, n).forEach((s, i) => {
    const cx = PDF_MARGIN + i * (cardW + gap);
    doc.setDrawColor(...STMT_RGB.line);
    doc.setFillColor(...STMT_RGB.white);
    doc.roundedRect(cx, y, cardW, cardH, 8, 8, 'FD');
    doc.setFillColor(...STMT_RGB.teal);
    doc.rect(cx + 8, y + 10, 18, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...STMT_RGB.mute);
    doc.text(s.label.toUpperCase(), cx + 8, y + 22, { maxWidth: cardW - 14 });
    doc.setFontSize(12);
    doc.setTextColor(...STMT_RGB.navy);
    doc.text(rs(s.value), cx + 8, y + 40, { maxWidth: cardW - 14 });
  });

  return y + cardH + 14;
}