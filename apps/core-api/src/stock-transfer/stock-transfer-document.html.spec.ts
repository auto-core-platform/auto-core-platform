import { escapeHtml } from '../common/pdf/pdf-layout.js';
import {
  buildStockTransferDocumentHtml,
  sortPickLines,
  type StockTransferDocumentData,
} from './stock-transfer-document.html.js';

const BASE: StockTransferDocumentData = {
  kind: 'packing-slip',
  transferNumber: 'UML-2026-0007',
  fromSiteName: 'Wien',
  toSiteName: 'Graz',
  requestedAt: new Date('2026-03-02T09:00:00Z'),
  printedAt: new Date('2026-03-03T09:00:00Z'),
  lines: [
    { sku: 'B-2', name: 'Bremsscheibe', qty: '4', binCode: 'B-01' },
    { sku: 'A-1', name: 'Ölfilter', qty: '2', binCode: 'A-07' },
    { sku: 'C-3', name: 'Wischer <b>', qty: '1', binCode: null },
  ],
};

describe('stock transfer document html', () => {
  it('sorts pick lines by bin, bin-less last', () => {
    expect(sortPickLines(BASE.lines).map((l) => l.sku)).toEqual([
      'A-1',
      'B-2',
      'C-3',
    ]);
  });

  it('renders number, barcode, sites, SKU, name, qty and bin in German', () => {
    const html = buildStockTransferDocumentHtml(BASE, 'de', escapeHtml);
    expect(html).toContain('Packzettel Umlagerung');
    expect(html).toContain('UML-2026-0007');
    expect(html).toContain('<svg');
    expect(html).toContain('Wien');
    expect(html).toContain('Graz');
    expect(html).toContain('Ölfilter');
    expect(html).toContain('A-07');
    expect(html.indexOf('A-07')).toBeLessThan(html.indexOf('B-01'));
  });

  it('escapes user content', () => {
    const html = buildStockTransferDocumentHtml(BASE, 'de', escapeHtml);
    expect(html).toContain('Wischer &lt;b&gt;');
    expect(html).not.toContain('Wischer <b>');
  });

  it('renders the delivery note in English', () => {
    const html = buildStockTransferDocumentHtml(
      { ...BASE, kind: 'delivery-note' },
      'en',
      escapeHtml,
    );
    expect(html).toContain('Transfer delivery note');
    expect(html).toContain('Part no.');
  });

  it('omits the barcode when the number cannot be encoded', () => {
    const html = buildStockTransferDocumentHtml(
      { ...BASE, transferNumber: 'UML-€' },
      'de',
      escapeHtml,
    );
    expect(html).not.toContain('<svg');
    expect(html).toContain('UML-€');
  });
});
