import { describe, expect, it, vi } from 'vitest';
import {
  buildInvoiceListWhere,
  findInvoiceIdsByCompactNumber,
  invoiceListFilterContext,
  parseInvoiceSearchAmount,
  invoiceListNeedsBalance,
  parseInvoiceStatusFilter,
  resolveInvoiceCursorLimit,
  resolveInvoiceCursorSort,
  withUnsentFlag,
} from './invoice-list-cursor.js';

describe('invoice list cursor helpers', () => {
  it.each([
    [undefined, undefined, 'date', 'desc'],
    ['date', undefined, 'date', 'asc'],
    ['invoice_number', 'desc', 'invoice_number', 'desc'],
    ['number', undefined, 'invoice_number', 'asc'],
    ['number', 'desc', 'invoice_number', 'desc'],
  ])(
    'WHEN sort is (%s, %s) THEN the cursor sort is %s %s (newest first without a sort)',
    (sortField, sortDirection, field, direction) => {
      expect(
        resolveInvoiceCursorSort(
          sortField,
          sortDirection as 'asc' | 'desc' | undefined,
        ),
      ).toMatchObject({ field, direction });
    },
  );

  it('WHEN the sort is the nullable number THEN the keyset treats null numbers (drafts) as a separate tail', () => {
    expect(resolveInvoiceCursorSort('invoice_number').config.nullable).toBe(
      true,
    );
    expect(resolveInvoiceCursorSort('invoice_number').config).toMatchObject({
      nullable: true,
      secondary: {
        prismaField: 'draft_number_seq',
        valueKind: 'int',
        nullable: true,
      },
    });
    expect(resolveInvoiceCursorSort('date').config).toMatchObject({
      prismaField: 'date_day',
      nullable: false,
      secondary: {
        prismaField: 'invoice_number',
        valueKind: 'string',
        nullable: true,
      },
    });
  });

  it.each(['customer', 'status', 'total_gross', 'constructor', '__proto__'])(
    'WHEN the sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolveInvoiceCursorSort(sortField)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );

  it.each([
    [undefined, 50],
    ['40', 40],
    ['100', 100],
    ['100000', 100],
  ])('WHEN limit is %s THEN the effective limit is %d', (limit, expected) => {
    expect(resolveInvoiceCursorLimit(limit)).toBe(expected);
  });

  it.each(['abc', '0', '-5', '1.5'])(
    'WHEN limit is %o THEN 400 INVALID_PAGINATION, never a silent correction (AUT-2538)',
    (limit) => {
      expect(() => resolveInvoiceCursorLimit(limit)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'INVALID_PAGINATION' }),
        }),
      );
    },
  );

  it('finds a draft by its product number within the tenant', () => {
    const where = buildInvoiceListWhere('tenant-1', { search: 'RE-D-1042' });
    expect(where.tenant_id).toBe('tenant-1');
    expect(where.OR).toContainEqual({
      draft_number: { contains: 'RE-D-1042', mode: 'insensitive' },
    });
  });

  it('WHEN there is no search THEN the where clause is only the tenant filter', () => {
    expect(buildInvoiceListWhere('tenant-1', { search: '  ' })).toEqual({
      tenant_id: 'tenant-1',
    });
  });

  it('WHEN the search has two words THEN every word must hit the customer and the tenant is repeated on the relation', () => {
    const where = buildInvoiceListWhere('tenant-1', { search: 'erika muster' });

    expect(where.tenant_id).toBe('tenant-1');
    const customerBranch = (where.OR ?? [])[1] as {
      customer: { is: { tenant_id: string; AND: unknown[] } };
    };
    expect(customerBranch.customer.is.tenant_id).toBe('tenant-1');
    expect(customerBranch.customer.is.AND).toHaveLength(2);
  });

  it.each([
    ['1068', '1068.00'],
    ['1068.00', '1068.00'],
    ['1068,00', '1068.00'],
    ['1.068,00', '1068.00'],
    ['1.068', '1068.00'],
    ['12,5', '12.50'],
    ['W-12345AB', null],
    ['2026-0007', null],
    ['1.2.3', null],
  ])('WHEN the search is %s THEN the exact amount is %s', (search, amount) => {
    expect(parseInvoiceSearchAmount(search)).toBe(amount);
  });

  it('WHEN the search is a plate THEN the invoice vehicle is matched on the normalized plate inside the tenant', () => {
    const withHyphen = buildInvoiceListWhere('tenant-1', {
      search: 'W-12345AB',
    });
    const withoutHyphen = buildInvoiceListWhere('tenant-1', {
      search: 'w12345ab',
    });
    const vehicleBranch = {
      vehicle: {
        is: {
          tenant_id: 'tenant-1',
          OR: expect.arrayContaining([
            { plate_normalized: { contains: 'W12345AB' } },
          ]),
        },
      },
    };

    expect(withHyphen.OR).toContainEqual(vehicleBranch);
    expect(withoutHyphen.OR).toContainEqual(vehicleBranch);
  });

  it('WHEN the search is an order number THEN the sales and workshop order of the invoice are matched inside the tenant', () => {
    const where = buildInvoiceListWhere('tenant-1', { search: 'SO-2026-6' });

    expect(where.OR).toContainEqual({
      sales_order: {
        is: {
          tenant_id: 'tenant-1',
          invoice_only: false,
          order_number: { contains: 'SO-2026-6', mode: 'insensitive' },
        },
      },
    });
    expect(where.OR).toContainEqual({
      workshop_order: {
        is: {
          tenant_id: 'tenant-1',
          order_number: { contains: 'SO-2026-6', mode: 'insensitive' },
        },
      },
    });
  });

  it('WHEN the search is an amount THEN the gross total is compared exactly, and plain text adds no amount filter', () => {
    expect(
      buildInvoiceListWhere('t', { search: '1.068,00' }).OR,
    ).toContainEqual({ total_gross: '1068.00' });
    expect(
      JSON.stringify(buildInvoiceListWhere('t', { search: 'Moser' }).OR),
    ).not.toContain('total_gross');
  });

  it.each(['DRAFT', 'pai'])(
    'WHEN the search is the invoice status raw value %s THEN the status is not searched',
    (search) => {
      expect(buildInvoiceListWhere('t', { search }).OR).not.toContainEqual({
        status: expect.anything(),
      });
    },
  );

  it('WHEN the search only differs in surrounding blanks THEN the cursor filter context is equal', () => {
    expect(invoiceListFilterContext({ search: ' RE ' })).toEqual(
      invoiceListFilterContext({ search: 'RE' }),
    );
  });

  const NOW = new Date('2030-06-15T12:00:00.000Z');

  it('WHEN the status is DRAFT THEN the where clause keeps the tenant scope and only matches drafts', () => {
    expect(buildInvoiceListWhere('tenant-1', { status: 'DRAFT' }, NOW)).toEqual(
      {
        tenant_id: 'tenant-1',
        AND: [
          { tenant_id: 'tenant-1' },
          { OR: [{ status: { in: ['DRAFT'] } }] },
        ],
      },
    );
  });

  it('WHEN the status is DRAFT,ISSUED THEN both statuses match', () => {
    expect(
      buildInvoiceListWhere('tenant-1', { status: 'DRAFT, ISSUED' }, NOW),
    ).toEqual({
      tenant_id: 'tenant-1',
      AND: [
        { tenant_id: 'tenant-1' },
        { OR: [{ status: { in: ['DRAFT', 'ISSUED'] } }] },
      ],
    });
  });

  it('WHEN the status is OVERDUE THEN issued or finalized invoices past their due date with a balance match', () => {
    const where = buildInvoiceListWhere(
      'tenant-1',
      { status: 'OVERDUE' },
      NOW,
      ['inv-1'],
    );
    expect(where.AND).toContainEqual({
      OR: [
        {
          status: { in: ['FINALIZED', 'ISSUED'] },
          due_date: { lt: new Date('2030-06-15T00:00:00.000Z') },
          id: { in: ['inv-1'] },
        },
      ],
    });
  });

  it('WHEN it is 00:30 Vienna THEN an invoice due yesterday is overdue (cut-off is the Vienna day, not the UTC day)', () => {
    const justAfterViennaMidnight = new Date('2030-06-14T22:30:00.000Z');
    const where = buildInvoiceListWhere(
      'tenant-1',
      { status: 'OVERDUE' },
      justAfterViennaMidnight,
      ['inv-1'],
    );
    expect(where.AND).toContainEqual({
      OR: [
        {
          status: { in: ['FINALIZED', 'ISSUED'] },
          due_date: { lt: new Date('2030-06-15T00:00:00.000Z') },
          id: { in: ['inv-1'] },
        },
      ],
    });
  });

  it('WHEN the status is OPEN THEN only issued or finalized invoices with a balance match, without a due date condition', () => {
    const where = buildInvoiceListWhere('tenant-1', { status: 'OPEN' }, NOW, [
      'inv-1',
    ]);
    expect(where.AND).toContainEqual({
      OR: [{ status: { in: ['FINALIZED', 'ISSUED'] }, id: { in: ['inv-1'] } }],
    });
  });

  it('WHEN no invoice has a balance THEN OPEN matches the empty id list instead of every invoice', () => {
    const where = buildInvoiceListWhere('tenant-1', { status: 'OPEN' }, NOW);
    expect(where.AND).toContainEqual({
      OR: [{ status: { in: ['FINALIZED', 'ISSUED'] }, id: { in: [] } }],
    });
  });

  it('WHEN OPEN and OVERDUE are combined THEN the balance ids are bound once, as OPEN covers OVERDUE (AUT-4935)', () => {
    const open = buildInvoiceListWhere('tenant-1', { status: 'OPEN' }, NOW, [
      'inv-1',
    ]);
    expect(
      buildInvoiceListWhere('tenant-1', { status: 'OPEN,OVERDUE' }, NOW, [
        'inv-1',
      ]),
    ).toEqual(open);
  });

  it('WHEN the status is only DRAFT or PAID THEN no balance lookup is needed, for OPEN and OVERDUE it is', () => {
    expect(invoiceListNeedsBalance({ status: 'DRAFT,PAID' })).toBe(false);
    expect(invoiceListNeedsBalance({})).toBe(false);
    expect(invoiceListNeedsBalance({ status: 'OPEN' })).toBe(true);
    expect(invoiceListNeedsBalance({ status: 'DRAFT,OVERDUE' })).toBe(true);
  });

  it('WHEN status and search are combined THEN both must match', () => {
    const where = buildInvoiceListWhere(
      'tenant-1',
      { status: 'PAID', search: 'RE-2026' },
      NOW,
    );
    expect(where.AND).toEqual([
      expect.objectContaining({
        OR: [
          { invoice_number: { contains: 'RE-2026', mode: 'insensitive' } },
          expect.objectContaining({ customer: expect.anything() }),
          { draft_number: { contains: 'RE-2026', mode: 'insensitive' } },
          expect.objectContaining({ vehicle: expect.anything() }),
          expect.objectContaining({ sales_order: expect.anything() }),
          expect.objectContaining({ workshop_order: expect.anything() }),
          expect.objectContaining({ items: expect.anything() }),
        ],
      }),
      { OR: [{ status: { in: ['PAID'] } }] },
    ]);
  });

  it('WHEN there is no status THEN nothing is filtered and the context has no status', () => {
    expect(parseInvoiceStatusFilter(' , ')).toBeUndefined();
    expect(invoiceListFilterContext({})).toEqual({ search: '', status: [] });
  });

  it('WHEN the status order differs THEN the cursor filter context is equal', () => {
    expect(invoiceListFilterContext({ status: 'ISSUED,OVERDUE' })).toEqual(
      invoiceListFilterContext({ status: 'OVERDUE, ISSUED' }),
    );
  });

  it.each(['BOGUS', 'DRAFT,BOGUS', 'draft'])(
    'WHEN the status is %s THEN it is rejected with LIST_STATUS_INVALID',
    (status) => {
      expect(() => parseInvoiceStatusFilter(status)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'LIST_STATUS_INVALID' }),
        }),
      );
    },
  );

  const orOf = (search: string) =>
    buildInvoiceListWhere('tenant-1', { search }, NOW).OR ?? [];

  it.each(['%', '_'])(
    'WHEN the search is %s THEN it is matched as a normal character (AUT-3331)',
    (search) => {
      const or = JSON.stringify(orOf(search));
      expect(or).toContain(JSON.stringify(`\\${search}`));
      expect(or).not.toContain(JSON.stringify(search));
    },
  );

  it('WHEN the search is a VIN fragment with O THEN the tenant vehicle VIN is searched (AUT-3331)', () => {
    expect(orOf('TYDEMO00001')).toContainEqual({
      vehicle: {
        is: {
          tenant_id: 'tenant-1',
          OR: expect.arrayContaining([
            { vin: { contains: 'TYDEMO00001', mode: 'insensitive' } },
          ]),
        },
      },
    });
  });

  it('WHEN the search is a date THEN the invoice date is matched (AUT-3331)', () => {
    expect(orOf('20.12.2026')).toContainEqual({
      date_day: new Date('2026-12-20T00:00:00.000Z'),
    });
  });

  it('WHEN the search is a word THEN the line text of the tenant is searched, not for two characters (AUT-3331)', () => {
    expect(orOf('Kindersitz')).toContainEqual({
      items: {
        some: {
          tenant_id: 'tenant-1',
          description: { contains: 'Kindersitz', mode: 'insensitive' },
        },
      },
    });
    expect(JSON.stringify(orOf('ab'))).not.toContain('description');
  });

  it('WHEN numbers were matched without separators THEN their ids are part of the search (AUT-3331)', () => {
    const where = buildInvoiceListWhere(
      'tenant-1',
      { search: 'RE20260077' },
      NOW,
      [],
      ['inv-77'],
    );
    expect(where.OR).toContainEqual({ id: { in: ['inv-77'] } });
  });
});

describe('withUnsentFlag (AUT-3332)', () => {
  const row = { status: 'ISSUED' as const, id: 'inv-1' };

  it.each([
    ['an issued invoice without a delivery', row, true],
    ['a sent one', { ...row, deliveries: [{ id: 'd-1' }] }, false],
    [
      'one sent as e-invoice',
      { ...row, eInvoiceDocument: { dispatches: [{ id: 'x' }] } },
      false,
    ],
    ['a draft', { ...row, status: 'DRAFT' as const }, false],
  ])('WHEN it is %s THEN is_unsent is %s', (_case, invoice, unsent) => {
    expect(withUnsentFlag(invoice)).toEqual({
      id: 'inv-1',
      status: invoice.status,
      is_unsent: unsent,
    });
  });
});

describe('findInvoiceIdsByCompactNumber (AUT-3333)', () => {
  it('WHEN only the hidden order of a free invoice holds the number THEN the invoice is not found', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'free',
        invoice_number: 'RE-2026-0001',
        draft_number: null,
        sales_order: { order_number: 'FREE-4a1b', invoice_only: true },
        workshop_order: null,
      },
    ]);

    await expect(
      findInvoiceIdsByCompactNumber(
        { invoice: { findMany } },
        'tenant-1',
        'free4a',
      ),
    ).resolves.toEqual([]);
    expect(JSON.stringify(findMany.mock.calls[0])).toContain(
      '"invoice_only":false',
    );
  });

  it('WHEN own or order numbers hold the search THEN exactly those invoices are found', async () => {
    const order = (order_number: string) => ({
      order_number,
      invoice_only: false,
    });
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        { id: 'own', invoice_number: 'RE-26-7', draft_number: null },
        { id: 'sales', invoice_number: 'X-1', draft_number: null },
        { id: 'workshop', invoice_number: 'X-2', draft_number: null },
        { id: 'loose', invoice_number: 'R-X-E-26-7', draft_number: null },
      ])
      .mockResolvedValueOnce([
        { id: 'sales', sales_order: order('RE 26 7'), workshop_order: null },
        { id: 'workshop', sales_order: null, workshop_order: order('re267') },
        { id: 'loose', sales_order: order('R9E267'), workshop_order: null },
      ]);

    await expect(
      findInvoiceIdsByCompactNumber(
        { invoice: { findMany } },
        'tenant-1',
        're267',
      ),
    ).resolves.toEqual(['own', 'sales', 'workshop']);
    expect(findMany.mock.calls[1][0].where).toEqual({
      tenant_id: 'tenant-1',
      id: { in: ['sales', 'workshop', 'loose'] },
    });
  });
});
