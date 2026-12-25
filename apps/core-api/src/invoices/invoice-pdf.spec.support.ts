import type { TypstBlock, TypstDocument } from '../pdf-typst/typst-document.js';
import { buildInvoiceDocument } from './invoice-pdf.document.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';

function blockStrings(block: TypstBlock): string[] {
  switch (block.type) {
    case 'title':
      return [block.text, block.aside ?? ''];
    case 'section':
    case 'text':
      return [block.text];
    case 'fields':
    case 'totals':
      return block.rows.flatMap((row) => [row.label, row.value]);
    case 'columns':
      return block.columns.flat().flatMap(blockStrings);
    case 'table':
      return [
        ...block.columns.map((column) => column.label),
        ...block.rows.flatMap((row) => row.cells),
      ];
    case 'box':
    case 'keep':
      return block.blocks.flatMap(blockStrings);
    case 'barcode':
      return [block.value];
    case 'signature':
      return [block.caption];
    case 'checklist':
      return block.items.map((item) => item.label);
    default:
      return [];
  }
}

/** Everything a document prints in its body, in reading order, with plain spaces. */
export function documentText(document: TypstDocument): string {
  return document.snapshot.blocks
    .flatMap(blockStrings)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const buildTestInvoiceDocument = (snapshot: InvoiceSnapshot) =>
  buildInvoiceDocument(snapshot, { tenantId: 'tenant-a' });

export const invoiceText = (snapshot: InvoiceSnapshot): string =>
  documentText(buildTestInvoiceDocument(snapshot));
