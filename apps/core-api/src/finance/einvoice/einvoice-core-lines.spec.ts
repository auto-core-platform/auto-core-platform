import { einvoiceProfiles } from './einvoice-profile.registry.js';
import { assertTaxCase } from './einvoice-standard-invoice.js';
import { invoiceInput } from './einvoice-standard-invoice.spec.support.js';

describe('AUT-644 e-invoice', () => {
  it('refuses VAT on an old part until its representation is confirmed', () => {
    const input = invoiceInput(einvoiceProfiles[0]);
    const snapshot = {
      ...input.snapshot,
      items: [{ ...input.snapshot.items[0], core_value_net: '50.00' }],
    };

    expect(() => assertTaxCase({ snapshot })).toThrow(
      'Invoices with VAT on an old part cannot be issued as e-invoices yet.',
    );
  });
});
