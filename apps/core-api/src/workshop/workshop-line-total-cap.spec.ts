import { UnprocessableEntityException } from '@nestjs/common';
import { DEFAULT_VAT_RATE } from '../invoices/invoice-creation.helpers.js';
import { assertDocumentTotalsWithinCap } from './workshop-document-total-cap.js';
import {
  assertLineSumWithinCap,
  assertOrderLineSumWithinCap,
  assertOrderLineSumWithinCapAfterAdd,
  sumLineTotals,
} from './workshop-line-total-cap.js';

describe('workshop line total cap (AUT-2495)', () => {
  it('sums net and gross, a gross price counting as entered in gross', () => {
    const factor = 1 + Number(DEFAULT_VAT_RATE) / 100;
    const { net, gross } = sumLineTotals([
      { quantity: 2, unitPrice: 100 },
      { quantity: 1, unitPrice: 0, grossUnitPrice: 120 },
    ]);
    expect(Number(net)).toBeCloseTo(200 + 120 / factor, 6);
    expect(Number(gross)).toBeCloseTo(200 * factor + 120, 6);
  });

  it('accepts a gross sum exactly at the cap', () => {
    expect(() =>
      assertLineSumWithinCap([
        { quantity: 1, unitPrice: 0, grossUnitPrice: 9_999_999.99 },
      ]),
    ).not.toThrow();
  });

  it('answers 422 when only the gross sum passes the cap (net 8.5 M plus VAT, as at preview and send)', () => {
    expect(() =>
      assertLineSumWithinCap([{ quantity: 1, unitPrice: 9_000_000 }]),
    ).toThrow(UnprocessableEntityException);
  });

  it.each([
    [[{ quantity: 1, unitPrice: 10_000_000 }]],
    [[{ quantity: 2, unitPrice: 99_999_999.99 }]],
    [
      [
        { quantity: 1, unitPrice: 9_999_999.99 },
        { quantity: 1, unitPrice: 0.01 },
      ],
    ],
  ])(
    'answers 422 ESTIMATE_TOTAL_TOO_LARGE for a sum above the cap (%j)',
    (lines) => {
      try {
        assertLineSumWithinCap(lines);
        throw new Error('expected a 422');
      } catch (error) {
        expect(error).toBeInstanceOf(UnprocessableEntityException);
        expect((error as UnprocessableEntityException).getStatus()).toBe(422);
        expect((error as UnprocessableEntityException).getResponse()).toEqual(
          expect.objectContaining({ code: 'ESTIMATE_TOTAL_TOO_LARGE' }),
        );
      }
    },
  );

  it('counts the lines of the other tasks of the order', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([
        { quantity: '1.000', unit_price: '6000000.00', gross_unit_price: null },
      ]);
    const queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = {
      $queryRaw: queryRaw,
      workshopTask: {
        findMany: jest.fn().mockResolvedValue([{ id: 'task-1' }]),
      },
      workshopTaskLineItem: { findMany },
    } as never;
    await expect(
      assertOrderLineSumWithinCap(prisma, {
        tenantId: 't1',
        siteId: 's1',
        orderId: 'o1',
        taskId: 'task-1',
        items: [{ qty: 1, unitPrice: 3_000_000 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    // Every task of the order is locked before the sum is read, so parallel saves cannot pass the cap together.
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          workshop_task: {
            is: { workshop_order_id: 'o1', id: { not: 'task-1' } },
          },
        }),
      }),
    );
    await expect(
      assertOrderLineSumWithinCap(prisma, {
        tenantId: 't1',
        siteId: 's1',
        orderId: 'o1',
        taskId: 'task-1',
        items: [{ qty: 1, unitPrice: 1_000_000 }],
      }),
    ).resolves.toBeUndefined();
  });

  it('leaves cancelled part lines out of the sum, as estimate and invoice do', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      workshopTask: {
        findMany: jest.fn().mockResolvedValue([{ id: 'task-1' }]),
      },
      workshopTaskLineItem: { findMany },
    } as never;

    await assertOrderLineSumWithinCap(prisma, {
      tenantId: 't1',
      siteId: 's1',
      orderId: 'o1',
      taskId: 'task-1',
      items: [{ qty: 1, unitPrice: 1_000_000 }],
    });
    await assertOrderLineSumWithinCapAfterAdd(prisma, {
      tenantId: 't1',
      siteId: 's1',
      orderId: 'o1',
      added: [{ quantity: 1, unit_price: 1_000_000 }],
    });

    // A cancelled 9 M line is not read, so a new 1 M line is accepted.
    for (const call of findMany.mock.calls) {
      expect(call[0].where.OR).toEqual([
        { part_execution_status: null },
        { part_execution_status: { not: 'CANCELLED' } },
      ]);
    }
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  describe('document totals (preview and send)', () => {
    it('accepts totals at the cap', () => {
      expect(() =>
        assertDocumentTotalsWithinCap({
          total_net: '9999999.99',
          total_gross: '9999999.99',
        }),
      ).not.toThrow();
    });

    it.each([
      // Net at the cap, gross above it through VAT.
      { total_net: '9999999.99', total_gross: '11899999.99' },
      { total_net: '10000000.00', total_gross: '10000000.00' },
      { total_net: '1000000000000.00', total_gross: '1190000000000.00' },
    ])('answers 422 ESTIMATE_TOTAL_TOO_LARGE for %j', (totals) => {
      try {
        assertDocumentTotalsWithinCap(totals);
        throw new Error('expected a 422');
      } catch (error) {
        expect(error).toBeInstanceOf(UnprocessableEntityException);
        expect((error as UnprocessableEntityException).getResponse()).toEqual(
          expect.objectContaining({ code: 'ESTIMATE_TOTAL_TOO_LARGE' }),
        );
      }
    });
  });
});
