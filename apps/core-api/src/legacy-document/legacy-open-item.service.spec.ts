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

  function build(legacyCount: number, invoices: unknown[] = [], net = '15.00') {
    const countMock = jest.fn(() => Promise.resolve(legacyCount));
    const aggregate = jest.fn(() =>
      Promise.resolve({
        _sum: { remaining_amount: new Prisma.Decimal(net) },
      }),
    );
    const findMany = jest.fn(() => Promise.resolve(invoices));
    const service = new LegacyOpenItemService(
      {
        legacyDocument: { count: countMock, aggregate },
        invoice: { findMany },
      } as never,
      { getTenantId: () => Promise.resolve('t1') } as never,
    );
    return { service, countMock, aggregate, findMany };
  }

  const flag = (has_overdue: boolean) => ({ customer_id: 'c1', has_overdue });

  it('flags a customer with overdue legacy items without exposing amounts, scoped to the tenant', async () => {
    const { service, countMock } = build(2);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true),
    );
    const [args] = countMock.mock.calls[0] as unknown as [
      { where: { tenant_id: string; customer_id: string } },
    ];
    expect(args.where.tenant_id).toBe('t1');
    expect(args.where.customer_id).toBe('c1');
  });

  it.each(['0.00', '-485.00'])(
    'gives no flag for overdue legacy items when the net balance is %s',
    async (net) => {
      const { service, aggregate } = build(1, [], net);
      await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
        flag(false),
      );
      const [args] = aggregate.mock.calls[0] as unknown as [
        { where: { tenant_id: string; customer_id: string } },
      ];
      expect(args.where.tenant_id).toBe('t1');
      expect(args.where.customer_id).toBe('c1');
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
    expect(args.where.customer_id).toBe('c1');
    expect(args.where.status.in).not.toContain('DRAFT');
    expect(args.where.status.in).not.toContain('CANCELLED');
    expect(args.where.due_date.lt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('gives one yes when legacy items and ACP invoices are both overdue', async () => {
    const { service } = build(1, [invoice()]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(true),
    );
  });

  it('does not flag a customer without overdue legacy items or with only settled invoices', async () => {
    const { service } = build(0, [invoice(100)]);
    await expect(service.customerOverdueFlag('c1')).resolves.toEqual(
      flag(false),
    );
  });
});
