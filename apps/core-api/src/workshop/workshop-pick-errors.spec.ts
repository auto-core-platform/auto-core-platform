import { describe, expect, it } from 'vitest';
import type { HttpException } from '@nestjs/common';
import {
  pickChangedConcurrentlyError,
  pickDestinationNotToteError,
  pickInsufficientStockError,
  pickLineNotCatalogBackedError,
  pickOrderNotEligibleError,
  pickQuantityExceedsLineError,
  pickQuantityExceedsReservedError,
  pickSourceBinMissingError,
  pickSourceLocationUnavailableError,
  pickSourceStockUnavailableError,
  pickQuantityNotWholeError,
  pickStagingIncompleteError,
  pickStockMissingError,
  pickToteMismatchError,
} from './workshop-pick-errors.js';

describe('workshop-pick-errors', () => {
  const cases: Array<[HttpException, number, Record<string, string>]> = [
    [
      pickQuantityExceedsReservedError({
        lineId: 'l1',
        itemNo: 'OIL-1',
        requested: '2',
        available: '1',
      }),
      422,
      {
        code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_RESERVED',
        lineId: 'l1',
        itemNo: 'OIL-1',
        requested: '2',
        available: '1',
      },
    ],
    [
      pickQuantityNotWholeError({ itemNo: 'OIL-1', unit: 'pcs' }),
      422,
      {
        code: 'WORKSHOP_PICK_QUANTITY_NOT_WHOLE',
        itemNo: 'OIL-1',
        unit: 'pcs',
      },
    ],
    [
      pickStagingIncompleteError({ lineId: 'l1', itemNo: 'OIL-1' }),
      422,
      {
        code: 'WORKSHOP_PICK_STAGING_INCOMPLETE',
        lineId: 'l1',
        itemNo: 'OIL-1',
      },
    ],
    [
      pickLineNotCatalogBackedError(),
      422,
      { code: 'WORKSHOP_PICK_LINE_NOT_CATALOG_BACKED' },
    ],
    [
      pickSourceLocationUnavailableError('bin-1'),
      422,
      { code: 'WORKSHOP_PICK_SOURCE_LOCATION_UNAVAILABLE' },
    ],
    [
      pickSourceBinMissingError('OIL-1'),
      422,
      { code: 'WORKSHOP_PICK_SOURCE_BIN_MISSING', itemNo: 'OIL-1' },
    ],
    [
      pickStockMissingError({
        itemId: 'i1',
        locationId: 'bin-1',
        itemNo: 'OIL-1',
      }),
      422,
      { code: 'WORKSHOP_PICK_STOCK_MISSING', itemNo: 'OIL-1' },
    ],
    [
      pickInsufficientStockError({
        itemId: 'i1',
        locationId: 'bin-1',
        itemNo: 'OIL-1',
        requested: '2',
        available: '1',
      }),
      422,
      {
        code: 'WORKSHOP_PICK_INSUFFICIENT_STOCK',
        itemNo: 'OIL-1',
        requested: '2',
        available: '1',
      },
    ],
    [
      pickSourceStockUnavailableError(),
      422,
      { code: 'WORKSHOP_PICK_SOURCE_STOCK_UNAVAILABLE' },
    ],
    [
      pickOrderNotEligibleError('COMPLETED'),
      422,
      { code: 'WORKSHOP_PICK_ORDER_NOT_ELIGIBLE' },
    ],
    [
      pickDestinationNotToteError(),
      422,
      { code: 'WORKSHOP_PICK_DESTINATION_NOT_TOTE' },
    ],
    [
      pickQuantityExceedsLineError({
        lineId: 'l1',
        itemNo: 'OIL-1',
        requested: '5',
        open: '2',
      }),
      422,
      {
        code: 'WORKSHOP_PICK_QUANTITY_EXCEEDS_LINE',
        lineId: 'l1',
        itemNo: 'OIL-1',
        requested: '5',
        open: '2',
      },
    ],
    [pickToteMismatchError(), 409, { code: 'WORKSHOP_PICK_TOTE_MISMATCH' }],
    [
      pickChangedConcurrentlyError('Workshop order changed.'),
      409,
      { code: 'WORKSHOP_PICK_CHANGED_CONCURRENTLY' },
    ],
  ];

  it.each(cases)(
    '%# carries status, code and params',
    (error, status, body) => {
      expect(error.getStatus()).toBe(status);
      expect(error.getResponse()).toEqual(expect.objectContaining(body));
    },
  );
});
