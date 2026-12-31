import { SalesOrderStatus } from '@prisma/client';
import { describe, expect, it } from '@jest/globals';
import { notReturnable } from './sales-delivery-return.js';

describe('notReturnable (AUT-4537)', () => {
  it('says that everything is back when the order was cancelled by the last return', () => {
    expect(notReturnable(SalesOrderStatus.CANCELLED).getResponse()).toEqual({
      code: 'SALES_DELIVERY_FULLY_RETURNED',
      message: 'Everything from this delivery has already been returned.',
    });
  });

  it.each([SalesOrderStatus.INVOICED, SalesOrderStatus.CONFIRMED, undefined])(
    'keeps the hint to the credit note for %s',
    (status) => {
      expect(notReturnable(status).getResponse()).toMatchObject({
        code: 'SALES_DELIVERY_NOT_RETURNABLE',
      });
    },
  );
});
