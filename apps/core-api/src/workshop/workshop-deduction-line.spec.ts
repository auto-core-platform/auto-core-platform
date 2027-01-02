import { describe, expect, it, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Prisma } from '@prisma/client';
import { ReplaceWorkshopTaskLineItemDto } from './dto/replace-workshop-task-line-items.dto.js';
import {
  applyDeductionLines,
  assertWorkshopInvoiceNotBelowZero,
  deductionResponseFields,
  listDeductionAccounts,
} from './workshop-deduction-line.js';
import type { SubmittedLineItem } from './workshop-task-line-items.helpers.js';

const account = { id: 7, name: 'Deductions', tax_rate: new Prisma.Decimal(19) };

function transaction(accounts: unknown[] = [account]) {
  const findMany = vi.fn<() => Promise<unknown[]>>();
  findMany.mockResolvedValue(accounts);
  return {
    findMany,
    tx: { revenueGroup: { findMany } } as unknown as Prisma.TransactionClient,
  };
}

const item = (extra: Partial<SubmittedLineItem> = {}) =>
  ({
    type: 'FEE',
    itemNo: 'DED',
    description: 'Bonus card',
    qty: 1,
    unitPrice: -10,
    deductionReason: ' Redeemed ',
    revenueGroupId: account.id,
    ...extra,
  }) as SubmittedLineItem;

const stored = (deduction_reason: string | null) => ({
  id: 'line-1',
  type: 'FEE' as const,
  deduction_reason,
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as { response: { code: string } }).response.code;
  }
  return 'ACCEPTED';
};

describe('applyDeductionLines (AUT-4378)', () => {
  it('writes the customer as bearer, the trimmed reason, the account and its rate', async () => {
    const [line] = await applyDeductionLines(
      transaction().tx,
      't',
      [],
      [item({ costBearer: 'WARRANTY' })],
    );

    expect(line).toMatchObject({
      costBearer: 'CUSTOMER',
      customerSharePct: null,
      taxRate: 19,
      deduction: {
        deduction_reason: 'Redeemed',
        revenue_group_name: 'Deductions',
      },
    });
  });

  it('leaves other lines alone and reads no accounts', async () => {
    const { tx, findMany } = transaction();
    const lines = [item({ unitPrice: 10, deductionReason: undefined })];

    expect(await applyDeductionLines(tx, 't', [], lines)).toEqual(lines);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('keeps the stored reason and account of a deduction that sends none', async () => {
    const [line] = await applyDeductionLines(
      transaction().tx,
      't',
      [stored('Redeemed')],
      [
        item({
          id: 'line-1',
          deductionReason: undefined,
          revenueGroupId: undefined,
        }),
      ],
    );

    expect(line.deduction).toEqual({});
  });

  it.each<[string, Partial<SubmittedLineItem>, string | null, string]>([
    ['a part', { type: 'PART' }, null, 'WORKSHOP_DEDUCTION_LINE_INVALID'],
    [
      'a discounted line',
      { lineDiscountPercent: 5 },
      null,
      'WORKSHOP_DEDUCTION_LINE_INVALID',
    ],
    [
      'a stored deduction turned positive',
      { id: 'line-1', unitPrice: 10 },
      'Redeemed',
      'WORKSHOP_DEDUCTION_LINE_INVALID',
    ],
    [
      'no reason',
      { deductionReason: undefined },
      null,
      'WORKSHOP_DEDUCTION_REASON_REQUIRED',
    ],
    [
      'an emptied reason',
      { id: 'line-1', deductionReason: ' ' },
      'Redeemed',
      'WORKSHOP_DEDUCTION_REASON_REQUIRED',
    ],
    [
      'no account',
      { revenueGroupId: undefined },
      null,
      'WORKSHOP_DEDUCTION_ACCOUNT_REQUIRED',
    ],
  ])('refuses %s', async (_label, extra, storedReason, code) => {
    const existing = extra.id ? [stored(storedReason)] : [];

    expect(
      await codeOf(
        applyDeductionLines(transaction().tx, 't', existing, [item(extra)]),
      ),
    ).toBe(code);
  });

  it('refuses an account that is not an active one of the tenant', async () => {
    const { tx } = transaction([]);

    expect(await codeOf(applyDeductionLines(tx, 't', [], [item()]))).toBe(
      'WORKSHOP_DEDUCTION_ACCOUNT_REQUIRED',
    );
  });
});

describe('deduction helpers (AUT-4378)', () => {
  it('refuses only totals below 0.00', () => {
    expect(() => assertWorkshopInvoiceNotBelowZero('-0.01')).toThrow(
      'must not be below 0.00',
    );
    expect(() => assertWorkshopInvoiceNotBelowZero('0.00')).not.toThrow();
  });

  it('adds reason and account to the response of a deduction only', () => {
    expect(deductionResponseFields({ deduction_reason: null })).toEqual({});
    expect(
      deductionResponseFields({
        deduction_reason: 'Redeemed',
        revenue_group_name: 'Deductions',
      }),
    ).toEqual({
      deductionReason: 'Redeemed',
      revenueAccountName: 'Deductions',
    });
  });

  it('lists accounts, and none when the tenant has none', async () => {
    const row = { id: 7, name: 'Deductions', account_number: '8736' };
    expect(await listDeductionAccounts(transaction([row]).tx, 't')).toEqual([
      { id: 7, name: 'Deductions', accountNumber: '8736' },
    ]);
    expect(await listDeductionAccounts(transaction([]).tx, 't')).toEqual([]);
  });
});

describe('line price sign (AUT-4378)', () => {
  const errorsFor = (extra: Record<string, unknown>) =>
    validateSync(
      plainToInstance(ReplaceWorkshopTaskLineItemDto, {
        type: 'FEE',
        itemNo: 'DED',
        description: 'Bonus card',
        qty: 1,
        unitPrice: -10,
        ...extra,
      }),
    ).map((error) => error.property);

  it('allows a negative price on a free fee line only', () => {
    expect(errorsFor({})).toEqual([]);
    expect(errorsFor({ type: 'LABOR' })).toEqual(['unitPrice']);
    expect(errorsFor({ type: 'PART' })).toEqual(['unitPrice']);
    expect(errorsFor({ standardFeeId: 'fee-1' })).toContain('unitPrice');
    expect(errorsFor({ unitPrice: -1e12 })).toEqual(['unitPrice']);
  });
});
