import { describe, expect, it } from 'vitest';
import { CostBearer, Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  LOANER_FEE_DESCRIPTION,
  LOANER_FEE_ITEM_NO,
  buildLoanerFeeLineItemData,
  resolveLoanerFeeQuantityDays,
} from './workshop-loaner-fee.helpers.js';
import { computeDocumentAmounts } from '../invoices/document-amounts.js';

const AT_VAT_RATE = new Prisma.Decimal(20);

const amount = (value: unknown) =>
  new Prisma.Decimal((value ?? 0) as string | number | Prisma.Decimal);

describe('workshop-loaner-fee.helpers', () => {
  it('defaults loaner days from the booking window', () => {
    expect(
      resolveLoanerFeeQuantityDays(
        '2026-10-12T09:00:00.000Z',
        '2026-10-14T09:00:00.000Z',
      ),
    ).toBe(2);
    expect(
      resolveLoanerFeeQuantityDays(
        '2026-10-12T09:00:00.000Z',
        '2026-10-12T10:00:00.000Z',
      ),
    ).toBe(1);
  });

  it('honors quantity_days override', () => {
    expect(
      resolveLoanerFeeQuantityDays(
        '2026-10-12T09:00:00.000Z',
        '2026-10-12T10:00:00.000Z',
        5,
      ),
    ).toBe(5);
  });

  it('AUT-4641: the automatic line states who pays it, never taking it from the task', () => {
    const row = buildLoanerFeeLineItemData({
      tenantId: 't-1',
      workshopTaskId: 'warranty-task',
      unitPriceCents: 4500,
      quantityDays: 1,
      vatRate: AT_VAT_RATE,
      costBearer: CostBearer.CUSTOMER,
    });
    expect(row.cost_bearer).toBe(CostBearer.CUSTOMER);
  });

  it('builds a FEE line for Leihwagen', () => {
    const row = buildLoanerFeeLineItemData({
      tenantId: 'tenant-1',
      workshopTaskId: 'task-1',
      unitPriceCents: 4500,
      quantityDays: 3,
      vatRate: AT_VAT_RATE,
      costBearer: CostBearer.CUSTOMER,
    });
    expect(row.type).toBe(WorkshopLineItemType.FEE);
    expect(row.item_no).toBe(LOANER_FEE_ITEM_NO);
    expect(row.description).toBe(LOANER_FEE_DESCRIPTION);
    expect(
      new Prisma.Decimal(
        (row.quantity ?? 0) as string | number | Prisma.Decimal,
      ).toString(),
    ).toBe('3');
    expect(
      new Prisma.Decimal(
        (row.unit_price ?? 0) as string | number | Prisma.Decimal,
      ).toString(),
    ).toBe('37.5');
    expect(amount(row.gross_unit_price).toString()).toBe('45');
  });

  it('AUT-4343: works the net price back with the German rate', () => {
    const row = buildLoanerFeeLineItemData({
      tenantId: 't-1',
      workshopTaskId: 'task-1',
      unitPriceCents: 11900,
      quantityDays: 1,
      vatRate: new Prisma.Decimal(19),
      costBearer: CostBearer.CUSTOMER,
    });
    expect(amount(row.unit_price).toFixed(2)).toBe('100.00');
  });

  it.each([
    [3900, 1, '39.00'],
    [3900, 3, '117.00'],
    [3500, 7, '245.00'],
  ])(
    'AUT-3986: a rate of %i cents for %i day(s) is billed as %s incl. VAT, never more than entered',
    (unitPriceCents, quantityDays, total) => {
      const row = buildLoanerFeeLineItemData({
        tenantId: 't-1',
        workshopTaskId: 'task-1',
        unitPriceCents,
        quantityDays,
        vatRate: AT_VAT_RATE,
        costBearer: CostBearer.CUSTOMER,
      });
      const amounts = computeDocumentAmounts([
        {
          id: 'fee',
          quantity: amount(row.quantity),
          unitPrice: amount(row.unit_price),
          grossUnitPrice: amount(row.gross_unit_price),
          taxRate: AT_VAT_RATE,
        },
      ]);
      expect(amounts.totalGross.toFixed(2)).toBe(total);
      expect(
        amounts.totalNet
          .add(amounts.totalTax)
          .add(amounts.roundingAmount)
          .toFixed(2),
      ).toBe(total);
    },
  );
});
