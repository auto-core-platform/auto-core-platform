/** A4 without browser header and footer (margin 0, the padding lives in the sheet) and no app chrome: only the sheet stays visible. */
export const PREPARE_PRINT_CSS = `
@page { size: A4; margin: 0; }
@media print {
  body * { visibility: hidden; }
  #prepare-print-sheet, #prepare-print-sheet * { visibility: visible; }
  #prepare-print-sheet { position: absolute; inset: 0 0 auto 0; width: 100%; padding: 12mm; background: Canvas; color: CanvasText; }
  .prepare-print-actions { display: none !important; }
  #prepare-print-sheet tr { break-inside: avoid; }
}
`
