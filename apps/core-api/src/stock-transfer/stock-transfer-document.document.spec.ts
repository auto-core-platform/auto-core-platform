import { beforeAll, describe, expect, it } from 'vitest';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { code128Bars } from '../common/pdf/code128.js';
import {
  inspectPdf,
  installTypst,
} from '../pdf-typst/typst-pdf.spec.support.js';
import type { TypstBlock } from '../pdf-typst/typst-document.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildStockTransferDocument } from './stock-transfer-document.document.js';
import {
  sortPickLines,
  type StockTransferDocumentData,
} from './stock-transfer-document.content.js';

const line = (index: number, binCode: string | null) => ({
  sku: `SKU-${index}`,
  name: `Teil ${index}`,
  qty: '2',
  binCode,
});

const data = (
  overrides: Partial<StockTransferDocumentData> = {},
): StockTransferDocumentData => ({
  kind: 'packing-slip',
  transferNumber: 'UML-2026-0007',
  fromSiteName: 'Wien',
  toSiteName: 'Graz',
  requestedAt: new Date('2026-03-02T09:00:00Z'),
  printedAt: new Date('2026-03-03T09:00:00Z'),
  lines: [line(1, null), line(2, 'B-02'), line(3, 'A-01')],
  ...overrides,
});

const blockOf = <T extends TypstBlock['type']>(
  blocks: TypstBlock[],
  type: T,
): Extract<TypstBlock, { type: T }> | undefined => {
  for (const block of blocks) {
    if (block.type === type) return block as Extract<TypstBlock, { type: T }>;
    if (block.type === 'columns') {
      const found = blockOf(block.columns.flat(), type);
      if (found) return found;
    }
  }
  return undefined;
};

describe('stock transfer documents (Typst)', () => {
  const renderer = new TypstRenderer();

  beforeAll(() => {
    installTypst();
  }, 180_000);

  it('sorts the pick list by bin, adds a check box column and encodes the transfer number', () => {
    const { snapshot } = buildStockTransferDocument('tenant-a', data(), 'de');
    const table = blockOf(snapshot.blocks, 'table');
    const barcode = blockOf(snapshot.blocks, 'barcode');

    expect(table?.rows.map((row) => row.cells[1])).toEqual([
      'SKU-3',
      'SKU-2',
      'SKU-1',
    ]);
    expect(table?.columns.at(-1)?.kind).toBe('checkbox');
    expect(barcode?.value).toBe('UML-2026-0007');
    expect(barcode?.bars).toEqual(code128Bars('UML-2026-0007').bars);
  });

  it('sorts pick lines by bin, bin-less last, then by part number', () => {
    expect(
      sortPickLines([line(2, null), line(3, 'B-01'), line(1, null)]).map(
        (row) => row.sku,
      ),
    ).toEqual(['SKU-3', 'SKU-1', 'SKU-2']);
  });

  it('writes sites, part number, name, quantity and bin of every line as literal text', () => {
    const { snapshot } = buildStockTransferDocument(
      'tenant-a',
      data({ lines: [{ ...line(1, 'A-07'), name: 'Wischer <b> Öl' }] }),
      'de',
    );
    const blocks = JSON.stringify(snapshot.blocks);

    expect(snapshot.title).toBe('Packzettel Umlagerung UML-2026-0007');
    expect(blocks).toContain('Wien');
    expect(blocks).toContain('Graz');
    expect(blockOf(snapshot.blocks, 'table')?.rows[0]?.cells).toEqual([
      '1',
      'SKU-1',
      'Wischer <b> Öl',
      '2',
      'A-07',
      '',
    ]);
  });

  it('keeps the requested line order on the English delivery note', () => {
    const { snapshot } = buildStockTransferDocument(
      'tenant-a',
      data({ kind: 'delivery-note' }),
      'en',
    );
    const table = blockOf(snapshot.blocks, 'table');

    expect(snapshot.title).toBe('Transfer delivery note UML-2026-0007');
    expect(table?.columns.map((column) => column.label)).toContain('Part no.');
    expect(table?.rows.map((row) => row.cells[1])).toEqual([
      'SKU-1',
      'SKU-2',
      'SKU-3',
    ]);
  });

  it('leaves the barcode out for a number Code 128 cannot hold', () => {
    const { snapshot } = buildStockTransferDocument(
      'tenant-a',
      data({ transferNumber: 'UML-Ä' }),
      'de',
    );

    expect(blockOf(snapshot.blocks, 'barcode')).toBeUndefined();
  });

  it.each([
    ['de', 'packing-slip'],
    ['en', 'packing-slip'],
    ['de', 'delivery-note'],
    ['en', 'delivery-note'],
  ] as const)(
    'renders the %s %s with headers and footer',
    async (locale, kind) => {
      const t = createPdfTranslator(locale);
      const { pages } = await inspectPdf(
        await renderer.render({
          tenantId: 'tenant-a',
          ...buildStockTransferDocument('tenant-a', data({ kind }), locale),
        }),
      );
      const text = pages.map((page) => page.text).join(' ');

      expect(pages).toHaveLength(1);
      for (const expected of [
        t(
          kind === 'packing-slip'
            ? 'stockTransfer.packingSlipTitle'
            : 'stockTransfer.deliveryNoteTitle',
        ),
        t('stockTransfer.qty'),
        'UML-2026-0007',
        'Wien',
        'Graz',
        t('stockTransfer.noBin'),
      ]) {
        expect(text).toContain(expected);
      }
    },
  );

  it('repeats the table header on every page of a long list', async () => {
    const lines = Array.from({ length: 90 }, (_, index) =>
      line(index, `A-${String(index).padStart(3, '0')}`),
    );
    const { pages } = await inspectPdf(
      await renderer.render({
        tenantId: 'tenant-a',
        ...buildStockTransferDocument('tenant-a', data({ lines }), 'de'),
      }),
    );

    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.text).toContain('SKU');
      expect(page.text).toContain(`von ${pages.length}`);
    }
    expect(pages.at(-1)?.text).toContain('Teil 89');
  });
});
