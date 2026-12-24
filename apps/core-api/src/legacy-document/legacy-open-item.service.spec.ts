import { Prisma } from '@prisma/client';
import {
  LegacyOpenItemService,
  legacyOpenItemSearchWhere,
} from './legacy-open-item.service.js';

describe('legacyOpenItemSearchWhere', () => {
  it('adds no condition for an empty or blank search', () => {
    expect(legacyOpenItemSearchWhere('t1', undefined)).toEqual({});
    expect(legacyOpenItemSearchWhere('t1', '   ')).toEqual({});
  });

  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
    ['RE_A_1001', 'RE\\_A\\_1001'],
    ['a\\b', 'a\\\\b'],
  ])('matches %s literally instead of as a wildcard', (term, escaped) => {
    const where = legacyOpenItemSearchWhere('t1', term);
    expect(JSON.stringify(where)).toContain(
      JSON.stringify({ startsWith: escaped, mode: 'insensitive' }),
    );
    expect(JSON.stringify(where)).toContain(
      JSON.stringify({ contains: escaped, mode: 'insensitive' }),
    );
    expect(JSON.stringify(where)).toContain('"tenant_id":"t1"');
  });

  it('matches the document number as prefix or every term in the tenant customer names', () => {
    expect(legacyOpenItemSearchWhere('t1', 'Franz Hub')).toEqual({
      OR: [
        { doc_no: { startsWith: 'Franz Hub', mode: 'insensitive' } },
        {
          customer: {
            tenant_id: 't1',
            AND: ['Franz', 'Hub'].map((term) => ({
              OR: [
                { company_name: { contains: term, mode: 'insensitive' } },
                { first_name: { contains: term, mode: 'insensitive' } },
                { last_name: { contains: term, mode: 'insensitive' } },
              ],
            })),
          },
        },
      ],
    });
  });
});

describe('LegacyOpenItemService.exportCsv', () => {
  const total = 2500;

  function build() {
    const findMany = jest.fn(
      ({
        skip,
        take,
      }: {
        skip: number;
        take: number;
        where?: { tenant_id?: string };
        orderBy?: unknown;
      }) =>
        Promise.resolve(
          Array.from({ length: Math.min(take, Math.max(total - skip, 0)) }).map(
            (_, i) => ({
              id: `id-${skip + i}`,
              doc_no: `RE-${String(skip + i).padStart(5, '0')}`,
              doc_type: 'INVOICE',
              customer: null,
              due_date: null,
              doc_date: null,
              original_amount: new Prisma.Decimal(1),
              remaining_amount: new Prisma.Decimal(1),
              payload_json: {},
            }),
          ),
        ),
    );
    const service = new LegacyOpenItemService(
      { legacyDocument: { findMany } } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, findMany };
  }

  it('exports every row once over several chunks in the list order, scoped to the tenant', async () => {
    const { service, findMany } = build();
    const lines: string[] = [];
    for await (const line of service.exportCsv({}, 'de')) lines.push(line);
    expect(lines).toHaveLength(total + 1);
    expect(new Set(lines.slice(1)).size).toBe(total);
    expect(findMany).toHaveBeenCalledTimes(3);
    for (const [args] of findMany.mock.calls) {
      expect(args.where?.tenant_id).toBe('t1');
      expect(args.orderBy).toEqual([
        { due_date: 'asc' },
        { doc_no: 'asc' },
        { id: 'asc' },
      ]);
    }
  });
});

describe('LegacyOpenItemService.exportCsv sorted', () => {
  it('reads the sort keys and each chunk inside the tenant and keeps the chosen order', async () => {
    const rows = ['2020-02-01', '2020-01-01'].map((due, index) => ({
      id: `id-${index}`,
      doc_no: `RE-${index}`,
      doc_date: new Date('2019-12-01T00:00:00.000Z'),
      due_date: new Date(`${due}T00:00:00.000Z`),
      instalment_due_date: null,
      currency: 'EUR',
      gross_total: new Prisma.Decimal(1),
      remaining_amount: new Prisma.Decimal(1),
      customer: null,
      payload_json: {},
    }));
    const findMany = jest.fn((args: { where: { tenant_id?: string } }) =>
      Promise.resolve(args.where.tenant_id === 't1' ? rows : []),
    );
    const service = new LegacyOpenItemService(
      { legacyDocument: { findMany } } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    const lines: string[] = [];
    for await (const line of service.exportCsv({ sort: 'dueDate' }, 'de')) {
      lines.push(line);
    }
    expect(lines.slice(1).map((line) => line.split(';')[2])).toEqual([
      'RE-1',
      'RE-0',
    ]);
    expect(findMany.mock.calls.map(([args]) => args.where.tenant_id)).toEqual([
      't1',
      't1',
    ]);
  });
});

describe('LegacyOpenItemService.customerOverdueFlag', () => {
  type InvoiceArgs = {
    where: {
      tenant_id: string;
      customer_id: string;
      status: { in: string[] };
      due_date: { lt: Date };
    };
  };

  /** An open ACP invoice of 100.00, already past due as far as the query goes. */
  const invoice = (paid = 0) => ({
    total_gross: new Prisma.Decimal(100),
    credit_notes: [],
    payments:
      paid > 0 ? [{ status: 'SETTLED', amount: new Prisma.Decimal(paid) }] : [],
  });

  function build(legacyCount: number, invoices: unknown[] = []) {
    const countMock = jest.fn(() => Promise.resolve(legacyCount));
    const findMany = jest.fn(() => Promise.resolve(invoices));
    const findFirst = jest.fn(() =>
      Promise.resolve({ payload_json: { balance_as_of: '2026-07-22' } }),
    );
    const service = new LegacyOpenItemService(
      {
        legacyDocument: { count: countMock, findFirst },
        invoice: { findMany },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, countMock, findMany };
  }

  const flag = (has_overdue: boolean, as_of: string | null = null) => ({
    customer_id: 'c1',
    has_overdue,
    as_of,
  });

  it('flags a customer with overdue legacy items without exposing amounts, scoped to the tenant', async () => {
    const { service, countMock } = build(2);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true, '2026-07-22'),
    );
    const [args] = countMock.mock.calls[0] as unknown as [
      { where: { tenant_id: string; customer_id: string } },
    ];
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.customer_id).toBe('c1');
  });

  it('flags an overdue ACP invoice with yes/no only, read for the tenant and customer', async () => {
    const { service, findMany } = build(0, [invoice()]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true),
    );
    const [args] = findMany.mock.calls[0] as unknown as [InvoiceArgs];
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.customer_id).toBe('c1');
    expect(args.where.status.in).not.toContain('DRAFT');
    expect(args.where.status.in).not.toContain('CANCELLED');
    expect(args.where.due_date.lt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('gives one yes when legacy items and ACP invoices are both overdue', async () => {
    const { service } = build(1, [invoice()]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true, '2026-07-22'),
    );
  });

  it('does not flag a customer without overdue legacy items or with only settled invoices', async () => {
    const { service } = build(0, [invoice(100)]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(false),
    );
  });
});

describe('LegacyOpenItemService.customerTotals', () => {
  type Args = { where: unknown };

  function build(groups: unknown[], overdueRows: unknown[] = []) {
    const groupBy = jest.fn((_args: Args) => Promise.resolve(groups));
    const aggregate = jest.fn((_args: Args) =>
      Promise.resolve({
        _sum: { remaining_amount: new Prisma.Decimal(groups.length * 10) },
      }),
    );
    const findMany = jest.fn((_args: Args) => Promise.resolve(overdueRows));
    const customers = jest.fn((_args: Args) =>
      Promise.resolve([
        { id: 'c1', company_name: 'Alpha GmbH', first_name: null },
      ]),
    );
    const service = new LegacyOpenItemService(
      {
        legacyDocument: {
          groupBy,
          aggregate,
          findMany,
          findFirst: () =>
            Promise.resolve({ payload_json: { balance_as_of: '2000-01-31' } }),
        },
        customer: { findMany: customers },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, groupBy, aggregate, findMany, customers };
  }

  const group = (customer_id: string | null) => ({
    customer_id,
    _sum: { remaining_amount: new Prisma.Decimal(10) },
    _count: { _all: 1 },
  });

  it('returns one page of totals, counting customers and reading only the tenant', async () => {
    const overdueRow = {
      id: 'd1',
      doc_no: 'RE-1',
      doc_date: new Date('2000-01-01'),
      due_date: new Date('2000-02-01'),
      currency: 'EUR',
      gross_total: new Prisma.Decimal(10),
      remaining_amount: new Prisma.Decimal(10),
      customer_id: null,
      customer: null,
      payload_json: {},
    };
    const { service, groupBy, aggregate, findMany, customers } = build(
      [group('c1'), group(null)],
      [overdueRow],
    );
    const result = await service.customerTotals({}, { page: 2, pageSize: 1 });
    expect(result).toEqual({
      as_of: '2000-01-31',
      items: [
        {
          customer_id: null,
          customer_name: '',
          count: 1,
          remaining_amount: '10.00',
          overdue_amount: '10.00',
        },
      ],
      page: 2,
      page_size: 1,
      total: 2,
      totals: { remaining_amount: '20.00', overdue_amount: '10.00' },
      aging: { buckets: expect.any(Array) },
    });
    for (const mock of [groupBy, aggregate, findMany, customers]) {
      expect(JSON.stringify(mock.mock.calls[0][0].where)).toContain(
        '"tenant_id":"t1"',
      );
    }
  });

  it('is empty without a snapshot', async () => {
    const { service } = build([]);
    await expect(
      service.customerTotals({}, { page: 1, pageSize: 50 }),
    ).resolves.toMatchObject({
      items: [],
      total: 0,
      totals: { remaining_amount: '0.00', overdue_amount: '0.00' },
    });
  });
});

describe('LegacyOpenItemService.customerOptions', () => {
  it('caps the options, flags more matches and reads only the tenant', async () => {
    const findMany = jest.fn((_args: { where: unknown; take: number }) =>
      Promise.resolve(
        Array.from({ length: 21 }, (_, i) => ({
          id: `c${i}`,
          company_name: null,
          first_name: 'Franz',
          last_name: `Huber ${i}`,
        })),
      ),
    );
    const service = new LegacyOpenItemService(
      { customer: { findMany } } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    const result = await service.customerOptions({ search: 'Hub' });
    expect(result.options).toHaveLength(20);
    expect(result.options[0]).toEqual({
      customer_id: 'c0',
      customer_name: 'Franz Huber 0',
    });
    expect(result.has_more).toBe(true);
    const [args] = findMany.mock.calls[0];
    expect(args.take).toBe(21);
    expect(args.where).toMatchObject({
      tenant_id: 't1',
      legacyDocumentsAsCustomer: { some: { tenant_id: 't1' } },
    });
  });
});
