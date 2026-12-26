import { describe, expect, it } from '@jest/globals';
import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  allocateTenders,
  needsAmlConfirmation,
  readTenders,
} from './payment-allocation.js';

const money = (value: string | number) => new Prisma.Decimal(value);
const shares = (...amounts: number[]) =>
  amounts.map((amount, index) => ({
    invoiceId: `inv-${index + 1}`,
    amount: money(amount),
  }));
const printed = (parts: ReturnType<typeof allocateTenders>) =>
  parts.map((part) => [part.invoiceId, part.kind, part.amount.toFixed(2)]);

describe('register payment allocation (AUT-4489)', () => {
  it('case 6: 120.00 cash and 30.00 card over 100.00 and 50.00 make three parts, cash first', () => {
    expect(printed(allocateTenders(shares(100, 50), money(120)))).toEqual([
      ['inv-1', 'CASH', '100.00'],
      ['inv-2', 'CASH', '20.00'],
      ['inv-2', 'CARD', '30.00'],
    ]);
  });

  it('computes the change from the cash handed over', () => {
    const tenders = readTenders(shares(119), {
      cashAmount: '119.00',
      cardAmount: '0.00',
      cashGiven: '150.00',
    });
    expect(tenders.change.toFixed(2)).toBe('31.00');
  });

  it.each([
    ['tenders below the invoices', shares(119), '100.00', '0.00', undefined],
    ['less cash handed over than booked', shares(119), '119.00', '0.00', '100'],
    ['cash handed over for a card payment', shares(119), '0', '119.00', '5'],
    ['a zero line', shares(0, 119), '119.00', '0.00', undefined],
  ])('refuses %s', (_name, lines, cashAmount, cardAmount, cashGiven) => {
    expect(() =>
      readTenders(lines, { cashAmount, cardAmount, cashGiven }),
    ).toThrow(UnprocessableEntityException);
  });

  const none = new Map<string, Prisma.Decimal>();
  const warns = (
    amounts: number[],
    cash: number,
    earlier: Map<string, Prisma.Decimal> = none,
  ) =>
    needsAmlConfirmation(
      allocateTenders(shares(...amounts), money(cash)),
      earlier,
    );

  it('case 15: warns from 10,000.00 cash in one receipt', () => {
    expect(warns([6000, 6000], 12000)).toBe(true);
    expect(warns([10000], 10000)).toBe(true);
    expect(warns([9999.99], 9999.99)).toBe(false);
    expect(warns([6000, 6000], 9000)).toBe(false);
  });

  it('case 15: warns when the cash of one invoice adds up to 10,000.00', () => {
    const earlier = new Map([['inv-1', money(6000)]]);
    expect(warns([4500], 4500, earlier)).toBe(true);
    expect(warns([3999.99], 3999.99, earlier)).toBe(false);
  });
});
