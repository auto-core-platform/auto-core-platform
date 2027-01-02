import { describe, expect, it } from 'vitest';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { assertOrderEditable } from './workshop-order.helpers.js';

describe('assertOrderEditable', () => {
  it('refuses a cancelled order with a code and the stored message (AUT-4826)', () => {
    let error: unknown;
    try {
      assertOrderEditable({ status: WorkshopOrderStatus.CANCELLED });
    } catch (caught: unknown) {
      error = caught;
    }

    expect(error).toMatchObject({
      status: 400,
      message: 'Workshop order is cancelled',
      response: {
        code: 'WORKSHOP_ORDER_CANCELLED',
        message: 'Workshop order is cancelled',
      },
    });
  });

  it('refuses a completed stock preparation with a code and the stored message (AUT-4827)', () => {
    expect(() =>
      assertOrderEditable({
        status: WorkshopOrderStatus.COMPLETED,
        purpose: WorkshopOrderPurpose.STOCK_PREP,
      }),
    ).toThrow(
      expect.objectContaining({
        status: 400,
        message: 'Completed stock-prep orders cannot be edited',
        response: expect.objectContaining({
          code: 'WORKSHOP_STOCK_PREP_COMPLETED',
        }),
      }),
    );
  });
});
