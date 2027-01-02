import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { candidateSearch } from './bank-candidates.service.js';
import type { BankInvoice } from './bank-matching.query.js';

function invoice(number: string, gross: string, paid = '0'): BankInvoice {
  return {
    invoice_number: number,
    total_gross: new Prisma.Decimal(gross),
    credit_notes: [],
    payments:
      paid === '0'
        ? []
        : [{ status: 'SETTLED', amount: new Prisma.Decimal(paid) }],
  } as unknown as BankInvoice;
}

describe('candidateSearch', () => {
  it('pushes text queries to the database over number and customer name', () => {
    const { filter, matches } = candidateSearch(' Gruber ', 'tenant-1');
    expect(JSON.stringify(filter)).toContain('"contains":"Gruber"');
    expect(JSON.stringify(filter)).toContain('last_name');
    expect(
      candidateSearch('Markus Gruber', 'tenant-1').filter?.AND,
    ).toHaveLength(2);
    expect(matches(invoice('RE-1', '10'))).toBe(true);
  });

  it('AUT-2937: searches order numbers and "2026/0035" as "2026-0035", within the tenant', () => {
    const json = JSON.stringify(
      candidateSearch('2026/0035', 'tenant-1').filter,
    );
    expect(json).toContain('"invoice_number":{"contains":"2026-0035"');
    expect(json).toContain(
      '"workshop_order":{"is":{"tenant_id":"tenant-1","order_number":{"contains":"2026/0035"',
    );
    expect(json).toContain('"sales_order":{"is":{"tenant_id":"tenant-1"');
  });

  it('AUT-3333: leaves the hidden order of a free invoice out of the order number search', () => {
    const json = JSON.stringify(candidateSearch('FREE-4a', 'tenant-1').filter);
    expect(json).toContain(
      '"sales_order":{"is":{"tenant_id":"tenant-1","order_number":{"contains":"FREE-4a","mode":"insensitive"},"invoice_only":false}}',
    );
  });

  it.each(['W-123UA', 'W 123 UA', 'w123ua'])(
    'AUT-2937: searches "%s" as a plate of the tenant',
    (q) => {
      const json = JSON.stringify(candidateSearch(q, 'tenant-1').filter);
      expect(json).toContain(
        '"vehicle":{"is":{"tenant_id":"tenant-1","plate_normalized":{"contains":"W123UA"',
      );
    },
  );

  it.each([
    ['%', '\\\\%'],
    ['_', '\\\\_'],
  ])('escapes %s so it is searched literally', (q, escaped) => {
    const { filter } = candidateSearch(q, 'tenant-1');
    expect(JSON.stringify(filter)).toContain(`"contains":"${escaped}"`);
  });

  it('matches amount queries on outstanding balance, gross total and number', () => {
    const { filter, matches } = candidateSearch('47,40', 'tenant-1');
    expect(filter).toBeUndefined();
    expect(matches(invoice('RE-2026-0008', '100.00', '52.60'))).toBe(true);
    expect(matches(invoice('RE-2', '47.40'))).toBe(true);
    expect(matches(invoice('RE-3', '10.00'))).toBe(false);
    expect(
      candidateSearch('2026', 'tenant-1').matches(invoice('RE-2026-0004', '9')),
    ).toBe(true);
  });

  it.each(['2.196,48', '€ 2.196,48', '2 196,48', '2196,48', '2196.48'])(
    'finds the same invoice for "%s"',
    (q) => {
      const { filter, matches } = candidateSearch(q, 'tenant-1');
      expect(filter).toBeUndefined();
      expect(matches(invoice('RE-2026-0033', '2196.48'))).toBe(true);
      expect(matches(invoice('RE-2026-0034', '2196.40'))).toBe(false);
    },
  );

  it('treats "1.152" as amount 1152 and as invoice-number text without error', () => {
    const { matches } = candidateSearch('1.152', 'tenant-1');
    expect(matches(invoice('RE-1', '1152.00'))).toBe(true);
    expect(matches(invoice('RE-1.152', '5'))).toBe(true);
    expect(matches(invoice('RE-2', '5'))).toBe(false);
  });
});
