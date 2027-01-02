import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { InvoiceStatus, SalesOrderStatus } from '@prisma/client';
import {
  assertSalesOrderNumberEditable,
  nextSalesOrderNumber,
} from './sales-order-customer-number.helpers.js';

describe("customer's order number of a sales order (AUT-4910)", () => {
  it.each([
    ['trims a sent number', ' PO-1 ', false, 'PO-1'],
    ['empties a blank one', '  ', false, null],
    ['empties on null', null, false, null],
    ['keeps the stored one when nothing is sent', undefined, false, undefined],
    ['clears it for a new recipient', undefined, true, null],
    ['keeps one sent with a new recipient', 'PO-2', true, 'PO-2'],
  ])('%s', (_name, sent, changes, next) => {
    expect(nextSalesOrderNumber(sent, changes)).toBe(next);
  });

  const order = (status: SalesOrderStatus, invoice?: InvoiceStatus) => ({
    status,
    payer_order_number: 'PO-1',
    invoice: invoice ? { status: invoice } : null,
  });

  it.each([
    order(SalesOrderStatus.DELIVERED),
    order(SalesOrderStatus.DELIVERED, InvoiceStatus.DRAFT),
    order(SalesOrderStatus.COMPLETED),
  ])('stays editable before the invoice is issued: %o', (current) => {
    expect(() => assertSalesOrderNumberEditable(current, 'PO-2')).not.toThrow();
  });

  it.each([
    order(SalesOrderStatus.INVOICED),
    order(SalesOrderStatus.DELIVERED, InvoiceStatus.FINALIZED),
    order(SalesOrderStatus.DELIVERED, InvoiceStatus.PAID),
  ])('is locked once the invoice is issued: %o', (current) => {
    const change = () => assertSalesOrderNumberEditable(current, 'PO-2');

    expect(change).toThrow(ConflictException);
    expect(change).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'SALES_ORDER_NUMBER_LOCKED',
        }),
      }),
    );
    expect(() => assertSalesOrderNumberEditable(current, null)).toThrow(
      ConflictException,
    );
    // An unchanged number passes, so a notes edit of an issued order still saves.
    expect(() => assertSalesOrderNumberEditable(current, 'PO-1')).not.toThrow();
    expect(() =>
      assertSalesOrderNumberEditable(current, undefined),
    ).not.toThrow();
  });
});
