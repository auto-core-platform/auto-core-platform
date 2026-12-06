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
    const { filter, matches } = candidateSearch(' Gruber ');
    expect(JSON.stringify(filter)).toContain('"contains":"Gruber"');
    expect(JSON.stringify(filter)).toContain('last_name');
    expect(candidateSearch('Markus Gruber').filter?.AND).toHaveLength(2);
    expect(matches(invoice('RE-1', '10'))).toBe(true);
  });

  it('matches amount queries on outstanding balance, gross total and number', () => {
    const { filter, matches } = candidateSearch('47,40');
    expect(filter).toBeUndefined();
    expect(matches(invoice('RE-2026-0008', '100.00', '52.60'))).toBe(true);
    expect(matches(invoice('RE-2', '47.40'))).toBe(true);
    expect(matches(invoice('RE-3', '10.00'))).toBe(false);
    expect(candidateSearch('2026').matches(invoice('RE-2026-0004', '9'))).toBe(
      true,
    );
  });
});
