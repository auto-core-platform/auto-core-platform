import { describe, expect, it } from 'vitest';
import {
  buildCustomerStatementDocument,
  type CustomerStatementData,
} from './customer-statement.document.js';

const data = (
  over: Partial<CustomerStatementData> = {},
): CustomerStatementData => ({
  statementDay: '2026-12-30',
  language: 'de',
  customer: {
    type: 'COMPANY',
    company_name: 'Muster GmbH',
    first_name: 'Max',
    last_name: 'Muster',
  } as CustomerStatementData['customer'],
  seller: {
    name: 'Werkstatt GmbH',
    country_iso: 'AT',
    iban: 'AT611904300234573201',
  } as CustomerStatementData['seller'],
  branding: undefined,
  rows: [
    {
      invoiceNumber: 'RE-1',
      invoiceDay: '2026-11-02',
      dueDay: '2026-11-16',
      currency: 'EUR',
      gross: '1000.00',
      credited: '0.00',
      paid: '300.00',
      outstanding: '700.00',
    },
  ],
  total: '700.00',
  credit: '0.00',
  ...over,
});

const text = (over: Partial<CustomerStatementData> = {}) =>
  JSON.stringify(
    buildCustomerStatementDocument(data(over), { tenantId: 't' }).snapshot,
  );

describe('buildCustomerStatementDocument (AUT-4210)', () => {
  it('prints date, invoices with due date and part payment, sum and bank details', () => {
    const snapshot = text();
    for (const expected of [
      'Kontoauszug',
      '30.12.2026',
      'RE-1',
      '16.11.2026',
      '300,00',
      '700,00',
      'AT611904300234573201',
    ]) {
      expect(snapshot).toContain(expected);
    }
    expect(snapshot).not.toContain('Guthaben');
  });

  it('shows credit apart from the sum and no payment details when nothing is open', () => {
    const snapshot = text({ rows: [], total: '0.00', credit: '82.00' });
    expect(snapshot).toContain('Guthaben');
    expect(snapshot).toContain('82,00');
    expect(snapshot).toContain('Keine offenen Rechnungen.');
    expect(snapshot).not.toContain('AT611904300234573201');
  });

  it('follows the customer language and names foreign amounts as not summed', () => {
    const [row] = data().rows;
    const snapshot = text({
      language: 'en',
      rows: [row, { ...row, invoiceNumber: 'RE-2', currency: 'CHF' }],
    });
    expect(snapshot).toContain('Account statement');
    expect(snapshot).toContain('CHF');
    expect(snapshot).toContain(
      'Foreign currency amounts are not included in the total.',
    );
  });
});
