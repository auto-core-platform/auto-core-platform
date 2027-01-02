import { describe, expect, it } from 'vitest';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { ScannerBusinessError } from '../scanner-errors.js';
import { readPutAwayEntries, readStoringQuantity } from './storing-input.js';

describe('storing input', () => {
  it('reads a positive quantity with . or , as separator', () => {
    expect(readStoringQuantity({ Quantity: '2,5' }).toString()).toBe('2.5');
    expect(readStoringQuantity({ Quantity: '3' }).toString()).toBe('3');
  });

  it.each(['0', '-1', 'abc', '', '1e3'])(
    'refuses the quantity %o as a type-1 error',
    (value) => {
      expect(() => readStoringQuantity({ Quantity: value })).toThrow(
        ScannerBusinessError,
      );
    },
  );

  it('reads one item and several items, by id or by the first of the id list', () => {
    const one = readPutAwayEntries({
      PutArticleIntoStorageItems: {
        PutArticleIntoStorageItem: {
          ArticleStoringLineItemId: 'l1',
          StorageCode: 'R-12',
          Quantity: '2',
        },
      },
    });
    const many = readPutAwayEntries({
      PutArticleIntoStorageItems: {
        PutArticleIntoStorageItem: [
          {
            ArticleStoringLineItemIds: { string: ['l1', 'l2'] },
            StorageCode: 'R-12',
            Quantity: '1',
          },
          {
            ArticleStoringLineItemId: 'l3',
            StorageCode: 'R-13',
            Quantity: '4',
          },
        ],
      },
    });

    expect(one.map((e) => [e.lineId, e.storageCode])).toEqual([['l1', 'R-12']]);
    expect(many.map((e) => [e.lineId, e.quantity.toString()])).toEqual([
      ['l1', '1'],
      ['l3', '4'],
    ]);
  });

  it('refuses an empty list and an item without line or bin as a bad request', () => {
    expect(() => readPutAwayEntries({})).toThrow(BadRequestError);
    expect(() =>
      readPutAwayEntries({
        PutArticleIntoStorageItems: {
          PutArticleIntoStorageItem: { StorageCode: 'R-12', Quantity: '1' },
        },
      }),
    ).toThrow(BadRequestError);
  });
});
