import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { isFinancerTransfer } from './bank-financer.js';
import { scoreBankMatch } from './bank-match-score.js';

const loan = {
  kind: 'LOAN' as const,
  bank_name: 'Demo Autobank',
  contract_number: 'KR-4711',
};

const line = (reference: string, remitter: string | null = null) => ({
  reference_text: reference,
  remitter_name: remitter,
});

describe('payment of the bank of a loan', () => {
  it('is named by the contract number or paid by the bank itself', () => {
    expect(isFinancerTransfer(loan, line('Kredit KR-4711'))).toBe(true);
    expect(isFinancerTransfer(loan, line('x', 'Demo Autobank AG'))).toBe(true);
  });

  it('is not assumed for another payer, another contract or a normal sale', () => {
    expect(isFinancerTransfer(loan, line('KR-47110', 'Demo Kunde'))).toBe(
      false,
    );
    expect(isFinancerTransfer(null, line('KR-4711'))).toBe(false);
    expect(
      isFinancerTransfer({ ...loan, kind: 'LEASING' }, line('KR-4711')),
    ).toBe(false);
  });

  it('suggests the invoice whose contract number stands in the reference', () => {
    const result = scoreBankMatch(
      {
        availableAmount: new Prisma.Decimal(20000),
        reference_text: 'Auszahlung KR-4711',
        remitter_name: null,
        remitter_iban_last4: null,
      },
      {
        outstanding: new Prisma.Decimal(25000),
        name: 'Demo Kunde',
        number: 'RE-2000-0001',
        contractNumber: 'KR-4711',
      },
      false,
    );

    expect(result.reasons).toEqual([
      { code: 'CONTRACT_NO_IN_REFERENCE', value: 'KR-4711' },
    ]);
  });
});
