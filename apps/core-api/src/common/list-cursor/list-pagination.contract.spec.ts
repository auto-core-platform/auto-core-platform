import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { resolveCustomerCursorLimit } from '../../customer/customer-list-cursor.js';
import { resolveCreditNoteCursorLimit } from '../../credit-notes/credit-note-list-cursor.js';
import { resolveInventoryCountCursorLimit } from '../../inventory-count/inventory-count-list-cursor.js';
import { resolveInvoiceCursorLimit } from '../../sales/invoice-list-cursor.js';
import { resolveSalesOrderCursorLimit } from '../../sales/sales-order/sales-order-list-cursor.js';
import { resolvePurchaseInvoiceCursorLimit } from '../../purchase/purchase-invoice-list-cursor.js';
import { resolvePurchaseOrderCursorLimit } from '../../purchase/purchase-order-list-cursor.js';
import { resolveTyreSetCursorLimit } from '../../tyre-storage/tyre-set-list-cursor.js';
import { resolveGewaehrleistungDueCursorLimit } from '../../vehicle-stock/gewaehrleistung/gewaehrleistung-due-cursor.js';
import { resolveVehicleCursorLimit } from '../../vehicle/vehicle-list-cursor.js';
import { resolveVendorCursorLimit } from '../../vendor/vendor-list-cursor.js';
import { resolveWorkshopEstimateCursorLimit } from '../../workshop/workshop-estimate-list-cursor.js';
import { resolveWorkshopOrderCursorLimit } from '../../workshop/workshop-order-list-cursor.js';
import { parsePaginationParams } from '../../workshop/workshop-controller.http-helpers.js';
import {
  assertNoPageModeLimit,
  parsePageModeParams,
  resolveListLimit,
} from './list-pagination.js';

const RESOLVERS: Array<[string, (limit?: string) => number]> = [
  ['customers', resolveCustomerCursorLimit],
  ['credit notes', resolveCreditNoteCursorLimit],
  ['inventory counts', resolveInventoryCountCursorLimit],
  ['invoices', resolveInvoiceCursorLimit],
  ['sales orders', resolveSalesOrderCursorLimit],
  ['purchase invoices', resolvePurchaseInvoiceCursorLimit],
  ['purchase orders', resolvePurchaseOrderCursorLimit],
  ['tyre sets', resolveTyreSetCursorLimit],
  ['gewaehrleistung due', resolveGewaehrleistungDueCursorLimit],
  ['vehicles', resolveVehicleCursorLimit],
  ['vendors', resolveVendorCursorLimit],
  ['workshop estimates', resolveWorkshopEstimateCursorLimit],
  ['workshop orders', resolveWorkshopOrderCursorLimit],
];

function codeOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return ((error as BadRequestException).getResponse() as { code?: string })
      .code;
  }
  return undefined;
}

describe('list pagination contract (AUT-2619)', () => {
  describe.each(RESOLVERS)('cursor limit of %s', (_name, resolve) => {
    it('defaults to 50', () => {
      expect(resolve(undefined)).toBe(50);
    });

    it.each(['-1', '0', 'abc', '1.5', '10x', ' ', '1e2'])(
      'rejects %j with 400 INVALID_PAGINATION',
      (value) => {
        expect(codeOf(() => resolve(value))).toBe('INVALID_PAGINATION');
      },
    );

    it('caps values above the maximum at 100', () => {
      expect(resolve('100000')).toBe(100);
      expect(resolve('100')).toBe(100);
    });

    it('keeps valid values', () => {
      expect(resolve('7')).toBe(7);
    });
  });

  describe('page mode', () => {
    it.each([
      ['abc', undefined],
      ['-5', undefined],
      ['0', undefined],
      [undefined, 'abc'],
      [undefined, '-1'],
      [undefined, '0'],
    ])('rejects page=%s pageSize=%s', (page, pageSize) => {
      expect(codeOf(() => parsePageModeParams(page, pageSize))).toBe(
        'INVALID_PAGINATION',
      );
      expect(codeOf(() => parsePaginationParams(page, pageSize))).toBe(
        'INVALID_PAGINATION',
      );
    });

    it('passes valid and absent values through', () => {
      expect(parsePageModeParams('2', '30')).toEqual({ page: 2, pageSize: 30 });
      expect(parsePageModeParams()).toEqual({
        page: undefined,
        pageSize: undefined,
      });
    });

    it('rejects limit instead of ignoring it', () => {
      expect(codeOf(() => assertNoPageModeLimit('10'))).toBe(
        'INVALID_PAGINATION',
      );
      expect(() => assertNoPageModeLimit(undefined)).not.toThrow();
    });
  });

  it('resolveListLimit honours a lower per-list maximum', () => {
    expect(resolveListLimit('80', 50, 50)).toBe(50);
  });
});
