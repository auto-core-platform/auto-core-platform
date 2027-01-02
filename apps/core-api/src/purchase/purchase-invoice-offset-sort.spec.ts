import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { purchaseInvoiceOffsetOrderBy } from './purchase-invoice-offset-sort.js';

describe('purchaseInvoiceOffsetOrderBy (AUT-3254)', () => {
  it.each([
    ['vendor.name', { vendor: { name: 'desc' } }],
    ['total_amount', { total_amount: 'desc' }],
    ['status', { status: 'desc' }],
  ])(
    'WHEN the list is sorted by %s THEN rows are ordered by it with an id tiebreaker',
    (sortBy, primary) => {
      expect(purchaseInvoiceOffsetOrderBy(sortBy, 'desc')).toEqual([
        primary,
        { id: 'desc' },
      ]);
    },
  );

  it.each(['invoice_number', 'toString', 'vendor'])(
    'WHEN %s is not a sortable column THEN the request is rejected',
    (sortBy) => {
      expect(() => purchaseInvoiceOffsetOrderBy(sortBy, 'asc')).toThrow(
        BadRequestException,
      );
    },
  );
});
