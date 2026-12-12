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
