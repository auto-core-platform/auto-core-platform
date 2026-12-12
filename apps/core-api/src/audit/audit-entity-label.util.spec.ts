import { deriveAuditEntityLabel } from './audit-entity-label.util.js';

describe('deriveAuditEntityLabel', () => {
  it('names a customer by company, else by first and last name', () => {
    expect(
      deriveAuditEntityLabel('Customer', {
        company_name: 'Huber GmbH',
        first_name: 'Hans',
        last_name: 'Huber',
      }),
    ).toBe('Huber GmbH');
    expect(
      deriveAuditEntityLabel('Customer', {
        company_name: ' ',
        first_name: 'Hans',
        last_name: 'Huber',
      }),
    ).toBe('Hans Huber');
  });

  it('names documents by their number and vehicles by plate, else make and model', () => {
    expect(
      deriveAuditEntityLabel('Invoice', { invoice_number: 'RE-2026-0007' }),
    ).toBe('RE-2026-0007');
    expect(deriveAuditEntityLabel('Vehicle', { plate: 'W-123AB' })).toBe(
      'W-123AB',
    );
    expect(
      deriveAuditEntityLabel('Vehicle', {
        plate: null,
        make: 'VW',
        model: 'Golf',
      }),
    ).toBe('VW Golf');
  });

  it('takes the first snapshot that yields a label and ignores unknown models and junk', () => {
    expect(
      deriveAuditEntityLabel('Invoice', null, { invoice_number: 'RE-1' }),
    ).toBe('RE-1');
    expect(
      deriveAuditEntityLabel('Invoice', { invoice_number: null }),
    ).toBeNull();
    expect(deriveAuditEntityLabel('FinanceSettings', { name: 'x' })).toBeNull();
    expect(deriveAuditEntityLabel('Customer', 'text', [])).toBeNull();
  });

  it('caps very long labels', () => {
    const label = deriveAuditEntityLabel('Vendor', { name: 'x'.repeat(500) });
    expect(label).toHaveLength(200);
  });
});
