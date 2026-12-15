import type jsPDF from 'jspdf';
import { BRAND_BLUE, BRAND_CYAN } from '@/components/BrandLogo';
import { MARK_PATHS, MARK_VIEWBOX } from '@/components/brandPaths';
function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

const BRAND_BLUE_RGB = hexRgb(BRAND_BLUE);
const BRAND_CYAN_RGB = hexRgb(BRAND_CYAN);

export const PDF_MARK_SIZE_PT = 28;

/** Inline AF monogram SVG (same geometry as {@link BrandMark}). */
export function afMonogramSvg(fill: string): string {
  const paths = MARK_PATHS.map((d) => `<path fill="${fill}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}">${paths}</svg>`;
}

/** Draw the AF mark in PDF headers — matches sidebar / login {@link BrandMark}. */
export function drawPdfBrandMark(
  doc: jsPDF,
  x: number,
  y: number,
  size = PDF_MARK_SIZE_PT,
  opts: { onDarkPlate?: boolean } = {},
): void {
  const onDark = opts.onDarkPlate !== false;
  doc.setFillColor(...BRAND_BLUE_RGB);
  doc.roundedRect(x, y, size, size, 5, 5, 'F');

  const svg = afMonogramSvg(onDark ? '#FFFFFF' : BRAND_BLUE);
  const docWithSvg = doc as jsPDF & { addSvgAsImage?: (s: string, x: number, y: number, w: number, h: number) => void };
  if (typeof docWithSvg.addSvgAsImage === 'function') {
    try {
      docWithSvg.addSvgAsImage(svg, x + 1, y + 1, size - 2, size - 2);
    } catch {
      drawAfTextFallback(doc, x, y, size, onDark);
    }
  } else {
    drawAfTextFallback(doc, x, y, size, onDark);
  }

  doc.setFillColor(...BRAND_CYAN_RGB);
  doc.circle(x + size - 6, y + size - 6, 3.5, 'F');
}

function drawAfTextFallback(doc: jsPDF, x: number, y: number, size: number, onDark: boolean) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(size * 0.38);
  doc.setTextColor(...(onDark ? [255, 255, 255] as [number, number, number] : BRAND_BLUE_RGB));
  doc.text('AF', x + size / 2, y + size * 0.62, { align: 'center' });
}