import { UnprocessableEntityException } from '@nestjs/common';
import {
  assertDocumentTotalsWithinCap,
  assertLineSumWithinCap,
  assertOrderLineSumWithinCap,
  sumLineAmounts,
} from './workshop-line-total-cap.js';

describe('workshop line total cap (AUT-2495)', () => {
  it('adds quantity times price and prefers a gross price', () => {
    expect(
      sumLineAmounts([
        { quantity: 2, unitPrice: 10 },
        { quantity: 1, unitPrice: 10, grossUnitPrice: 12.5 },
      ]).toString(),
    ).toBe('32.5');
  });

  it('accepts a sum exactly at the cap', () => {
    expect(() =>
      assertLineSumWithinCap([{ quantity: 1, unitPrice: 9_999_999.99 }]),
    ).not.toThrow();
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
        { quantity: '1.000', unit_price: '9000000.00', gross_unit_price: null },
      ]);
    const prisma = { workshopTaskLineItem: { findMany } } as never;
    await expect(
      assertOrderLineSumWithinCap(prisma, {
        tenantId: 't1',
        orderId: 'o1',
        taskId: 'task-1',
        items: [{ qty: 1, unitPrice: 1_000_000 }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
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
        orderId: 'o1',
        taskId: 'task-1',
        items: [{ qty: 1, unitPrice: 999_999.99 }],
      }),
    ).resolves.toBeUndefined();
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
      // Net at the cap, gross above it through 19 % VAT.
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
