import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nameWhere } from '../customer/customer-search-where.js';
import {
  findSimilarCustomerIds,
  legacyOpenItemSearchWhere,
} from './legacy-open-item-search-where.js';
import { LegacyOpenItemService } from './legacy-open-item.service.js';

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

  it('matches the document number as prefix or the name like the customer list', () => {
    expect(legacyOpenItemSearchWhere('t1', ' Franz   Hub ')).toEqual({
      OR: [
        { doc_no: { startsWith: 'Franz Hub', mode: 'insensitive' } },
        { customer: { tenant_id: 't1', ...nameWhere('Franz Hub') } },
      ],
    });
  });

  it.each([
    ['100', '100'],
    ['100,00', '100'],
    ['€ 1.234,56', '1234.56'],
    ['-12,00', '-12'],
  ])('also searches %s as remaining or original amount', (term, value) => {
    const amount = new Prisma.Decimal(value);
    expect(legacyOpenItemSearchWhere('t1', term).OR).toEqual(
      expect.arrayContaining([
        { remaining_amount: amount },
        { gross_total: amount },
      ]),
    );
  });

  it.each(['RE-100', 'Pölzl', '12345678901'])(
    'does not read %s as an amount',
    (term) => {
      expect(JSON.stringify(legacyOpenItemSearchWhere('t1', term))).not.toMatch(
        /remaining_amount|gross_total/,
      );
    },
  );
});

describe('findSimilarCustomerIds', () => {
  const customer = {
    id: 'c1',
    first_name: '',
    last_name: '',
    company_name: 'Taxi Pölzl KG',
  };

  function build(exact: { id: string } | null) {
    const findFirst = vi.fn(() => Promise.resolve(exact));
    const findMany = vi.fn(() => Promise.resolve([customer]));
    const prisma = {
      legacyDocument: { findFirst },
      customer: { findMany },
    } as never;
    return { prisma, findFirst, findMany };
  }

  it('finds the customer behind a typo, scoped to the tenant', async () => {
    const { prisma, findMany } = build(null);
    await expect(
      findSimilarCustomerIds(prisma, 't1', 'Pölzll'),
    ).resolves.toEqual(['c1']);
    for (const [args] of findMany.mock.calls as unknown as [
      { where: { tenant_id: string } },
    ][]) {
      expect(args.where.tenant_id).toBe('t1');
    }
  });

  it('looks for no similar names when something matches as typed', async () => {
    const { prisma, findMany } = build({ id: 'oi-1' });
    await expect(
      findSimilarCustomerIds(prisma, 't1', 'Pölzl'),
    ).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([
    'RE-2026-0012',
    'AR2024-00123',
    'AR202400123',
    'AR/2024/00123',
    '100,00',
  ])('never searches the number %s fuzzily', async (term) => {
    const { prisma, findMany } = build(null);
    await expect(findSimilarCustomerIds(prisma, 't1', term)).resolves.toEqual(
      [],
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('asks nothing without a search', async () => {
    const { prisma, findFirst } = build(null);
    await expect(findSimilarCustomerIds(prisma, 't1', '  ')).resolves.toEqual(
      [],
    );
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('LegacyOpenItemService.exportCsv', () => {
  const total = 2500;

  function build() {
    const findMany = vi.fn(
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
    const groupBy = vi.fn(() =>
      Promise.resolve([{ legal_entity_id: 'le-1' }]),
    );
    const service = new LegacyOpenItemService(
      { legacyDocument: { findMany, groupBy } } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, findMany };
  }

  it('exports every row once over several chunks in the list order, scoped to the tenant', async () => {
    const { service, findMany } = build();
    const lines: string[] = [];
    for await (const line of service.exportCsv({ sort: 'remaining' }, 'de')) {
      lines.push(line);
    }
    expect(lines).toHaveLength(total + 1);
    expect(new Set(lines.slice(1)).size).toBe(total);
    expect(findMany).toHaveBeenCalledTimes(3);
    for (const [args] of findMany.mock.calls) {
      expect(args.where?.tenant_id).toBe('t1');
      expect(args.orderBy).toEqual([
        { remaining_amount: { sort: 'asc', nulls: 'last' } },
        { doc_no: 'asc' },
        { id: 'asc' },
      ]);
    }
  });
});

describe('LegacyOpenItemService.exportCsv sorted', () => {
  it.each([undefined, 'dueDate'] as const)(
    'orders by the earliest open instalment and exports that date (sort %s)',
    async (sort) => {
      const item = (doc_no: string, due: string, rates: string[]) => ({
        id: doc_no,
        doc_no,
        doc_date: new Date('2019-12-01T00:00:00.000Z'),
        due_date: new Date(`${due}T00:00:00.000Z`),
        instalment_due_date: rates.length
          ? new Date(`${rates[0]}T00:00:00.000Z`)
          : null,
        currency: 'EUR',
        gross_total: new Prisma.Decimal(20),
        remaining_amount: new Prisma.Decimal(20),
        customer: null,
        payload_json: {
          instalments: rates.map((due_date) => ({
            due_date,
            remaining_amount: '10.00',
          })),
        },
      });
      const rows = [
        item('PLAIN', '2020-02-01', []),
        item('RATES', '2099-01-01', ['2020-01-01', '2099-01-01']),
      ];
      const service = new LegacyOpenItemService(
        {
          legacyDocument: {
            findMany: vi.fn(() => Promise.resolve(rows)),
            groupBy: vi.fn(() =>
              Promise.resolve([{ legal_entity_id: 'le-1' }]),
            ),
          },
        } as never,
        { getTenantId: () => Promise.resolve('t1') } as never,
      );
      const lines: string[] = [];
      for await (const line of service.exportCsv({ sort }, 'en')) {
        lines.push(line);
      }
      const cells = lines.slice(1).map((line) => line.split(';'));
      expect(cells.map((row) => [row[2], row[4]])).toEqual([
        ['RATES', '2020-01-01'],
        ['PLAIN', '2020-02-01'],
      ]);
    },
  );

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
    const findMany = vi.fn((args: { where: { tenant_id?: string } }) =>
      Promise.resolve(args.where.tenant_id === 't1' ? rows : []),
    );
    const groupBy = vi.fn(() =>
      Promise.resolve([{ legal_entity_id: 'le-1' }]),
    );
    const service = new LegacyOpenItemService(
      { legacyDocument: { findMany, groupBy } } as never,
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
      customer_id: { in: string[] };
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

  function build(legacyCount: number, invoices: unknown[] = [], net = '15.00') {
    const legacy = vi.fn(() =>
      Promise.resolve(
        legacyCount > 0
          ? [
              {
                customer_id: 'c1',
                payload_json: { balance_as_of: '2026-07-22' },
              },
            ]
          : [],
      ),
    );
    const groupBy = vi.fn(() =>
      Promise.resolve([
        {
          customer_id: 'c1',
          _sum: { remaining_amount: new Prisma.Decimal(net) },
        },
      ]),
    );
    const findMany = vi.fn(() =>
      Promise.resolve(
        invoices.map((row) => ({ customer_id: 'c1', ...(row as object) })),
      ),
    );
    const service = new LegacyOpenItemService(
      {
        legacyDocument: { findMany: legacy, groupBy },
        invoice: { findMany },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, legacy, groupBy, findMany };
  }

  const flag = (has_overdue: boolean, as_of: string | null = null) => ({
    customer_id: 'c1',
    has_overdue,
    as_of,
  });

  it('flags a customer with overdue legacy items without exposing amounts, scoped to the tenant', async () => {
    const { service, legacy } = build(2);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true, '2026-07-22'),
    );
    const [args] = legacy.mock.calls[0] as unknown as [
      { where: { tenant_id: string; customer_id: { in: string[] } } },
    ];
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.customer_id).toEqual({ in: ['c1'] });
  });

  it.each(['0.00', '-485.00'])(
    'gives no flag for overdue legacy items when the net balance is %s',
    async (net) => {
      const { service, groupBy } = build(1, [], net);
      await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
        flag(false),
      );
      const [args] = groupBy.mock.calls[0] as unknown as [
        { where: { tenant_id: string; customer_id: { in: string[] } } },
      ];
      expect(args.where.tenant_id).toBe('t1');
      expect(args.where.customer_id).toEqual({ in: ['c1'] });
    },
  );

  it('still flags an overdue ACP invoice when the legacy balance is a credit', async () => {
    const { service } = build(1, [invoice()], '-485.00');
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true),
    );
  });

  it('flags an overdue ACP invoice with yes/no only, read for the tenant and customer', async () => {
    const { service, findMany } = build(0, [invoice()]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true),
    );
    const [args] = findMany.mock.calls[0] as unknown as [InvoiceArgs];
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.customer_id).toEqual({ in: ['c1'] });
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

describe('LegacyOpenItemService.customerOverdueFlags', () => {
  const invoice = (customer_id: string, paid = 0) => ({
    customer_id,
    total_gross: new Prisma.Decimal(100),
    credit_notes: [],
    payments:
      paid > 0 ? [{ status: 'SETTLED', amount: new Prisma.Decimal(paid) }] : [],
  });

  function build(
    legacy: string[],
    invoices: unknown[],
    nets: Record<string, string> = {},
  ) {
    const legacyFindMany = vi.fn(() =>
      Promise.resolve(
        legacy.map((customer_id) => ({
          customer_id,
          payload_json: { balance_as_of: '2026-07-22' },
        })),
      ),
    );
    const groupBy = vi.fn(() =>
      Promise.resolve(
        legacy.map((customer_id) => ({
          customer_id,
          _sum: {
            remaining_amount: new Prisma.Decimal(nets[customer_id] ?? '15.00'),
          },
        })),
      ),
    );
    const invoiceFindMany = vi.fn(() => Promise.resolve(invoices));
    const service = new LegacyOpenItemService(
      {
        legacyDocument: { findMany: legacyFindMany, groupBy },
        invoice: { findMany: invoiceFindMany },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, legacyFindMany, groupBy, invoiceFindMany };
  }

  it('returns only the asked customers with overdue legacy items or invoices, in one query each, scoped to the tenant', async () => {
    const { service, legacyFindMany, groupBy, invoiceFindMany } = build(
      ['c1'],
      [invoice('c2'), invoice('c3', 100)],
    );
    await expect(
      service.customerOverdueFlags(['c1', 'c2', 'c3', 'c4']),
    ).resolves.toEqual({
      customers: [
        { customer_id: 'c1', as_of: '2026-07-22' },
        { customer_id: 'c2', as_of: null },
      ],
    });
    expect(legacyFindMany).toHaveBeenCalledTimes(1);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(invoiceFindMany).toHaveBeenCalledTimes(1);
    for (const mock of [legacyFindMany, invoiceFindMany]) {
      const [args] = mock.mock.calls[0] as unknown as [
        { where: { tenant_id: string; customer_id: { in: string[] } } },
      ];
      expect(args.where.tenant_id).toBe('t1');
      expect(args.where.customer_id).toEqual({ in: ['c1', 'c2', 'c3', 'c4'] });
    }
  });

  it('counts legacy items only for customers who owe on balance, invoices regardless (AUT-2980)', async () => {
    const { service, groupBy } = build(
      ['credit', 'zero', 'debt', 'invoiced'],
      [invoice('invoiced')],
      { credit: '-485.00', zero: '0.00', debt: '10.00', invoiced: '-485.00' },
    );
    await expect(
      service.customerOverdueFlags(['credit', 'zero', 'debt', 'invoiced']),
    ).resolves.toEqual({
      customers: [
        { customer_id: 'debt', as_of: '2026-07-22' },
        { customer_id: 'invoiced', as_of: null },
      ],
    });
    const [args] = groupBy.mock.calls[0] as unknown as [
      { where: { tenant_id: string } },
    ];
    expect(args.where.tenant_id).toBe('t1');
  });

  it('dates a customer of two legal entities with the older balance date (AUT-2971)', async () => {
    const { service, legacyFindMany } = build(['c1'], []);
    legacyFindMany.mockResolvedValue(
      ['2026-07-22', '2026-06-30'].map((balance_as_of) => ({
        customer_id: 'c1',
        payload_json: { balance_as_of },
      })),
    );
    await expect(service.customerOverdueFlags(['c1'])).resolves.toEqual({
      customers: [{ customer_id: 'c1', as_of: '2026-06-30' }],
    });
    const [args] = legacyFindMany.mock.calls[0] as unknown as [
      { distinct: string[] },
    ];
    expect(args.distinct).toEqual(['customer_id', 'legal_entity_id']);
  });

  it('returns no ids when nothing is overdue', async () => {
    const { service } = build([], []);
    await expect(service.customerOverdueFlags(['c1'])).resolves.toEqual({
      customers: [],
    });
  });
});

describe('LegacyOpenItemService.customerTotals', () => {
  type Args = { where: unknown };

  function build(groups: unknown[], overdueRows: unknown[] = []) {
    const groupBy = vi.fn((args: Args & { by?: string[] }) =>
      Promise.resolve<unknown[]>(
        args.by?.[0] === 'legal_entity_id'
          ? [{ legal_entity_id: 'le1', _sum: {}, _count: { _all: 0 } }]
          : groups,
      ),
    );
    const aggregate = vi.fn((_args: Args) =>
      Promise.resolve({
        _sum: { remaining_amount: new Prisma.Decimal(groups.length * 10) },
      }),
    );
    const findMany = vi.fn((_args: Args) => Promise.resolve(overdueRows));
    const customers = vi.fn((_args: Args) =>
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
          count: () => Promise.resolve(0),
          findFirst: () =>
            Promise.resolve({ payload_json: { balance_as_of: '2000-01-31' } }),
        },
        customer: { findMany: customers },
        legalEntity: {
          findMany: () =>
            Promise.resolve([{ id: 'le1', name: 'Autohaus Eins' }]),
        },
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
      legal_entities: [
        {
          legal_entity_id: 'le1',
          name: 'Autohaus Eins',
          as_of: '2000-01-31',
          count: 0,
          remaining_amount: '0.00',
          overdue_amount: '0.00',
        },
      ],
      closed: false,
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
      no_due_date_count: 0,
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
    const findMany = vi.fn((_args: { where: unknown; take: number }) =>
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

describe('LegacyOpenItemService.list', () => {
  it('reads rows, overdue sum and age groups over the same typo hits', async () => {
    const findMany = vi.fn((_args: { where: object }) => Promise.resolve([]));
    const service = new LegacyOpenItemService(
      {
        legacyDocument: {
          findMany,
          findFirst: () => Promise.resolve(null),
          count: () => Promise.resolve(0),
          aggregate: () => Promise.resolve({ _sum: {} }),
          groupBy: () => Promise.resolve([]),
        },
        legalEntity: { findMany: () => Promise.resolve([]) },
        migrationRun: { count: () => Promise.resolve(0) },
        customer: {
          findMany: () =>
            Promise.resolve([{ id: 'c1', company_name: 'Taxi Pölzl KG' }]),
        },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );

    await service.list({ search: 'Pölzll' }, { page: 1, pageSize: 50 });

    // The sort keys, the page, the overdue sum and the four age groups.
    expect(findMany).toHaveBeenCalledTimes(7);
    for (const [args] of findMany.mock.calls) {
      expect(JSON.stringify(args.where)).toContain(
        '{"customer_id":{"in":["c1"]}}',
      );
    }
  });
});

describe('LegacyOpenItemService without due date (AUT-2990)', () => {
  type Args = { where: Record<string, unknown> };

  function build() {
    const count = vi.fn((_args: Args) => Promise.resolve(3));
    const findMany = vi.fn((_args: Args) => Promise.resolve([]));
    const service = new LegacyOpenItemService(
      {
        legacyDocument: {
          findMany,
          findFirst: () => Promise.resolve(null),
          count,
          aggregate: () => Promise.resolve({ _sum: {} }),
          groupBy: () => Promise.resolve([]),
        },
        legalEntity: { findMany: () => Promise.resolve([]) },
        migrationRun: { count: () => Promise.resolve(0) },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, count, findMany };
  }

  const NO_DUE_DATE = {
    tenant_id: 't1',
    remaining_amount: { gt: new Prisma.Decimal(0) },
    due_date: null,
    instalment_due_date: null,
  };

  it('counts them per tenant, ignoring the overdue switch and the own filter', async () => {
    const { service, count } = build();
    const result = await service.list(
      { overdue: true, noDueDate: true },
      { page: 1, pageSize: 50 },
    );
    expect(result.no_due_date_count).toBe(3);
    // The first count is the list total, the second one the filter's figure.
    const figure = count.mock.calls[1][0].where;
    expect(figure).toMatchObject(NO_DUE_DATE);
    expect(figure).not.toHaveProperty('AND');
  });

  it('lists only receivables without any due date', async () => {
    const { service, findMany } = build();
    await service.list({ noDueDate: true }, { page: 1, pageSize: 50 });
    expect(findMany.mock.calls[0][0].where).toMatchObject(NO_DUE_DATE);
  });
});
