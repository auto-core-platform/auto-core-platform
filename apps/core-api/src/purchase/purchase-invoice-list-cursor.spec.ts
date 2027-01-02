import { Prisma } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { assertValidPurchaseInvoiceDue } from './purchase-invoice-due.js';
import {
  assertValidPurchaseInvoiceStatus,
  buildPurchaseInvoiceListWhere,
  parsePurchaseInvoiceSortDirection,
  resolvePurchaseInvoiceOffsetPaging,
  purchaseInvoiceListFilterContext,
  resolvePurchaseInvoiceCursorLimit,
  resolvePurchaseInvoiceCursorSort,
} from './purchase-invoice-list-cursor.js';

/** The alternatives of the first search word. */
function searchAlternatives(where: Prisma.PurchaseInvoiceWhereInput) {
  const conditions = [where.AND ?? []].flat();
  return conditions.at(-1)?.OR;
}

describe('purchase invoice list cursor helpers', () => {
  it('WHEN the document filter is "missing" THEN only bills without a document of the tenant match (AUT-3266)', () => {
    expect(
      buildPurchaseInvoiceListWhere('t1', { document: 'missing' }),
    ).toEqual({
      tenant_id: 't1',
      document_storage_key: null,
      supplier_e_invoice_receipt_id: null,
    });
  });

  it('WHEN the hold filter is "active" THEN only bills with a mark of the tenant that counts today match (AUT-4911)', () => {
    const where = buildPurchaseInvoiceListWhere('t1', { hold: 'active' });
    expect([where.AND].flat()).toEqual([
      expect.objectContaining({
        status: { in: ['DRAFT', 'POSTED'] },
        reverses_invoice_id: null,
        holds: {
          some: expect.objectContaining({
            tenant_id: 't1',
            released_at: null,
          }),
        },
      }),
    ]);
    expect(purchaseInvoiceListFilterContext({ hold: 'active' })).toMatchObject({
      hold: 'active',
    });
  });

  it.each([
    [undefined, undefined, 'due_date', 'asc'],
    ['due_date', 'desc', 'due_date', 'desc'],
    ['invoice_date', undefined, 'invoice_date', 'asc'],
    ['createdAt', 'desc', 'createdAt', 'desc'],
    ['vendor_invoice_number', undefined, 'vendor_invoice_number', 'asc'],
  ])(
    'WHEN sort is (%s, %s) THEN the cursor sort is %s %s (earliest due first by default)',
    (sortField, sortDirection, field, direction) => {
      expect(
        resolvePurchaseInvoiceCursorSort(
          sortField,
          sortDirection as 'asc' | 'desc' | undefined,
        ),
      ).toMatchObject({ field, direction });
    },
  );

  it('WHEN the sort is status or total THEN it is rejected and stays offset', () => {
    expect(() => resolvePurchaseInvoiceCursorSort('status')).toThrow();
    expect(() => resolvePurchaseInvoiceCursorSort('total_amount')).toThrow();
  });

  it('WHEN a limit is sent THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolvePurchaseInvoiceCursorLimit(undefined)).toBe(50);
    expect(() => resolvePurchaseInvoiceCursorLimit('0')).toThrow();
    expect(resolvePurchaseInvoiceCursorLimit('500')).toBe(100);
  });

  it('WHEN filters are set THEN the where is tenant-scoped and the hash binds vendor and status', () => {
    expect(buildPurchaseInvoiceListWhere('t1', {})).toEqual({
      tenant_id: 't1',
    });
    expect(
      buildPurchaseInvoiceListWhere('t1', { vendorId: 'v1', status: 'POSTED' }),
    ).toEqual({
      tenant_id: 't1',
      vendor_id: 'v1',
      status: 'POSTED',
      // The posted view lists open bills only: reversed bills and counter-entries are settled (AUT-2878).
      reverses_invoice_id: null,
      reversals: { none: { status: { not: 'CANCELLED' } } },
    });
    expect(purchaseInvoiceListFilterContext({ vendorId: 'v1' })).toEqual({
      vendorId: 'v1',
      status: '',
      due: '',
      search: '',
    });
  });

  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
  ])(
    'WHEN search is %s THEN it matches literally inside the tenant',
    (search, escaped) => {
      const literal = { contains: escaped, mode: 'insensitive' };
      const where = buildPurchaseInvoiceListWhere('t1', { search });
      expect(where.tenant_id).toBe('t1');
      expect(searchAlternatives(where)).toEqual(
        expect.arrayContaining([
          { vendor_invoice_number: literal },
          { invoice_number: literal },
          { vendor: { name: literal } },
        ]),
      );
    },
  );

  it('WHEN the search is padded THEN it is trimmed, also for the cursor filter hash', () => {
    expect(
      searchAlternatives(
        buildPurchaseInvoiceListWhere('t1', { search: '  UIA-ER-02 ' }),
      ),
    ).toContainEqual({
      vendor_invoice_number: { contains: 'UIA-ER-02', mode: 'insensitive' },
    });
    expect(purchaseInvoiceListFilterContext({ search: ' x ' })).toMatchObject({
      search: 'x',
    });
  });

  it.each([
    ['763,20', { total_amount: new Prisma.Decimal('763.20') }],
    ['763.20', { total_amount: new Prisma.Decimal('763.20') }],
    ['1.234,50', { total_amount: new Prisma.Decimal('1234.50') }],
    ['2 326,80', { total_amount: new Prisma.Decimal('2326.80') }],
    ['€ 763,20', { total_amount: new Prisma.Decimal('763.20') }],
    [
      '763',
      {
        total_amount: {
          gte: new Prisma.Decimal('763'),
          lt: new Prisma.Decimal('764'),
        },
      },
    ],
  ])(
    'WHEN search is the amount %s THEN the total is matched inside the tenant',
    (search, amountCondition) => {
      const where = buildPurchaseInvoiceListWhere('t1', { search });
      expect(where.tenant_id).toBe('t1');
      expect(where.AND).toHaveLength(1);
      expect(searchAlternatives(where)).toContainEqual(amountCondition);
    },
  );

  it('WHEN search is not an amount THEN no amount condition is added', () => {
    const where = buildPurchaseInvoiceListWhere('t1', { search: 'UIA-ER-02' });
    expect(JSON.stringify(where)).not.toContain('total_amount');
  });

  it('WHEN the search is blank THEN no search clause is added', () => {
    expect(buildPurchaseInvoiceListWhere('t1', { search: '   ' })).toEqual({
      tenant_id: 't1',
    });
  });

  it('WHEN the search is repeated (array) THEN it is rejected with 400 instead of crashing', () => {
    expect(() =>
      buildPurchaseInvoiceListWhere('t1', {
        search: ['a', 'b'] as unknown as string,
      }),
    ).toThrow(BadRequestException);
  });

  it('WHEN the status is unknown THEN cursor mode rejects it', () => {
    expect(() => assertValidPurchaseInvoiceStatus('POSTED')).not.toThrow();
    expect(() => assertValidPurchaseInvoiceStatus(undefined)).not.toThrow();
    expect(() => assertValidPurchaseInvoiceStatus('NOPE')).toThrow();
  });

  it('WHEN the direction is not asc or desc THEN it is ignored', () => {
    expect(parsePurchaseInvoiceSortDirection('desc')).toBe('desc');
    expect(parsePurchaseInvoiceSortDirection('up')).toBeUndefined();
    expect(parsePurchaseInvoiceSortDirection()).toBeUndefined();
  });

  it('WHEN offset paging is sent THEN invalid values give 400 and the page size is capped at 100', () => {
    expect(resolvePurchaseInvoiceOffsetPaging()).toEqual({
      page: 1,
      pageSize: 50,
    });
    expect(resolvePurchaseInvoiceOffsetPaging('3', '40')).toEqual({
      page: 3,
      pageSize: 40,
    });
    expect(() => resolvePurchaseInvoiceOffsetPaging('0', 'x')).toThrow();
    expect(resolvePurchaseInvoiceOffsetPaging('2', '500')).toEqual({
      page: 2,
      pageSize: 100,
    });
  });
});

describe('purchase invoice due filter (AUT-1531)', () => {
  const now = new Date('2026-12-14T10:00:00Z');

  it('WHEN due=overdue THEN the where is posted bills with a due date before today', () => {
    const where = buildPurchaseInvoiceListWhere(
      't1',
      { due: 'overdue', status: 'POSTED' },
      now,
    );
    expect(where).toMatchObject({
      tenant_id: 't1',
      status: 'POSTED',
      due_date: { lt: new Date('2026-12-14T00:00:00.000Z') },
    });
  });

  it('WHEN a due filter meets a non-posted status THEN nothing matches instead of replacing the status', () => {
    expect(
      buildPurchaseInvoiceListWhere(
        't1',
        { due: 'overdue', status: 'DRAFT' },
        now,
      ),
    ).toMatchObject({ status: 'POSTED', id: { in: [] } });
  });

  it('WHEN due=due_soon THEN the where spans today to today + 7 days', () => {
    expect(
      buildPurchaseInvoiceListWhere('t1', { due: 'due_soon' }, now),
    ).toMatchObject({
      status: 'POSTED',
      due_date: {
        gte: new Date('2026-12-14T00:00:00.000Z'),
        lt: new Date('2026-12-22T00:00:00.000Z'),
      },
    });
  });

  it('WHEN due=skonto THEN the where spans the Skonto deadline from today to today + 7 days (AUT-2587)', () => {
    const where = buildPurchaseInvoiceListWhere('t1', { due: 'skonto' }, now);
    expect(where).toMatchObject({
      status: 'POSTED',
      skonto_deadline: {
        gte: new Date('2026-12-14T00:00:00.000Z'),
        lt: new Date('2026-12-22T00:00:00.000Z'),
      },
    });
    expect(where).not.toHaveProperty('due_date');
    expect(() => assertValidPurchaseInvoiceDue('skonto')).not.toThrow();
  });

  it('WHEN due=pay_week with a search THEN both the union and the search stay applied (AUT-2768)', () => {
    const where = buildPurchaseInvoiceListWhere(
      't1',
      { due: 'pay_week', search: 'ER' },
      now,
    );
    expect(where).toMatchObject({ tenant_id: 't1', status: 'POSTED' });
    expect(where.AND).toHaveLength(2);
    expect([where.AND ?? []].flat()[0]).toEqual({
      OR: [
        { due_date: { lt: new Date('2026-12-22T00:00:00.000Z') } },
        {
          skonto_deadline: {
            gte: new Date('2026-12-14T00:00:00.000Z'),
            lt: new Date('2026-12-22T00:00:00.000Z'),
          },
        },
      ],
    });
    expect(searchAlternatives(where)).toContainEqual({
      vendor_invoice_number: { contains: 'ER', mode: 'insensitive' },
    });
  });

  it('WHEN the due value is unknown THEN it is rejected', () => {
    expect(() => assertValidPurchaseInvoiceDue('later')).toThrow(
      BadRequestException,
    );
    expect(() => assertValidPurchaseInvoiceDue(undefined)).not.toThrow();
  });
});
