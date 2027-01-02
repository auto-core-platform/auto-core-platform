import { describe, expect, it } from 'vitest';
import { einvoiceProfiles } from './einvoice-profile.registry.js';
import { serializeStandardInvoice } from './einvoice-cii.writer.js';
import { invoiceInput } from './einvoice-standard-invoice.spec.support.js';

/** A part at EUR 400 and the Altteil VAT line for an old part worth EUR 50. */
function exchangeInvoice() {
  const input = invoiceInput(einvoiceProfiles[0], {
    lines: [
      { quantity: '1', unit: 'pcs', price: '400.00', name: 'Lichtmaschine' },
      { quantity: '1', unit: 'c62', price: '0.00', name: 'Altteil' },
    ],
  });
  const [part, altteil] = input.snapshot.items;
  return {
    ...input,
    snapshot: {
      ...input.snapshot,
      items: [part, { ...altteil, core_value_net: '50.00', tax: '9.50' }],
      tax_breakdown: [
        { rate: '19.00', net: '400.00', tax: '85.50', gross: '485.50' },
      ],
      total_tax: '85.50',
      total_gross: '485.50',
    },
  };
}

describe('AUT-644 e-invoice', () => {
  it('writes the old part as a taxed line and the same amount without tax', () => {
    const { xml, document } = serializeStandardInvoice(exchangeInvoice());

    expect(
      document.lines.map(({ net, taxRate, quantity }) => [
        quantity,
        net,
        taxRate,
      ]),
    ).toEqual([
      ['1', '400.00', '19.00'],
      ['1', '50.00', '19.00'],
      ['-1', '-50.00', '0.00'],
    ]);
    expect(document.taxes).toEqual([
      { rate: '19.00', net: '450.00', tax: '85.50' },
      { rate: '0.00', net: '-50.00', tax: '0.00' },
    ]);
    expect(document.totals).toMatchObject({
      net: '400.00',
      tax: '85.50',
      due: '485.50',
    });
    expect(xml.toString()).toContain('<ram:CategoryCode>Z</ram:CategoryCode>');
  });
});
