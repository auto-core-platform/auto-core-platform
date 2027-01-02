import { describe, expect, it } from 'vitest';
import { salesOrderBarcode } from './sales-order-barcode.js';

describe('salesOrderBarcode (AUT-1205)', () => {
  it('encodes the S: contract number as Code 128', () => {
    const barcode = salesOrderBarcode('SO-2026-001');

    expect(barcode.scanner_number).toBe('S:SO-2026-001');
    expect(barcode.scanner_barcode_svg).toContain('<svg');
    expect(barcode.scanner_barcode_svg).toContain('role="img"');
  });

  it('has no barcode, but still the number, for characters Code 128 B cannot hold', () => {
    const barcode = salesOrderBarcode('AUFTRAG-Ä');

    expect(barcode).toEqual({
      scanner_number: 'S:AUFTRAG-Ä',
      scanner_barcode_svg: null,
    });
  });
});
