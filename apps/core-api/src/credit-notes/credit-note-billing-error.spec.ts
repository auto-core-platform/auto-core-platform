import { describe, expect, it } from 'vitest';
import { InvoiceOrigin, Prisma } from '@prisma/client';
import {
  assertCreditCause,
  assertWholeRestCredited,
} from './credit-note-billing-error.js';

const d = (value: string | number) => new Prisma.Decimal(value);
const refusal = (code: string) =>
  expect.objectContaining({ response: expect.objectContaining({ code }) });

const COLLECTIVE = InvoiceOrigin.COLLECTIVE_COUNTER;

describe('assertCreditCause (AUT-4541)', () => {
  it.each([
    [COLLECTIVE, 'FULL', undefined],
    [COLLECTIVE, 'PARTIAL', undefined],
    [COLLECTIVE, 'PARTIAL', true],
    [null, 'FULL', true],
  ] as const)(
    'refuses %s, %s, billing error %s',
    (origin, mode, billingError) => {
      expect(() => assertCreditCause(origin, { mode, billingError })).toThrow(
        refusal('CREDIT_NOTE_CAUSE_INVALID'),
      );
    },
  );

  it.each([
    [COLLECTIVE, 'FULL', true],
    [COLLECTIVE, 'FULL', false],
    [COLLECTIVE, 'PARTIAL', false],
    [null, 'FULL', undefined],
    [null, 'PARTIAL', false],
  ] as const)(
    'accepts %s, %s, billing error %s',
    (origin, mode, billingError) => {
      expect(() =>
        assertCreditCause(origin, { mode, billingError }),
      ).not.toThrow();
    },
  );
});

describe('assertWholeRestCredited (AUT-4541)', () => {
  const rest = (quantity: number, net: string) => ({
    quantity: d(quantity),
    net: d(net),
    tax: d(net).mul('0.2'),
    gross: d(net).mul('1.2'),
  });
  const remaining = new Map([
    ['filters', rest(4, '50.00')],
    ['free', rest(1, '0.00')],
    ['battery', rest(0, '0.00')],
  ]);
  const credited = (quantity: number) => [
    { originalItemId: 'filters', quantity: d(quantity) },
  ];

  it('does not need a free line or one that is credited already', () => {
    expect(() =>
      assertWholeRestCredited(true, credited(4), remaining),
    ).not.toThrow();
  });

  it.each([
    ['a part of a line', credited(3)],
    ['a line is missing', []],
  ])('refuses a rest that is not whole: %s', (_name, lines) => {
    expect(() => assertWholeRestCredited(true, lines, remaining)).toThrow(
      refusal('CREDIT_NOTE_BILLING_ERROR_NOT_FULL'),
    );
  });

  it('leaves returned goods and price reductions alone', () => {
    expect(() => assertWholeRestCredited(false, [], remaining)).not.toThrow();
  });
});
