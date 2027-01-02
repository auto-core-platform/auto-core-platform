import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';
import { LedgerService } from '../inventory/ledger.service.js';

import Decimal = Prisma.Decimal;
import {
  asMember,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

const COST = {
  unitCost: new Decimal('4.5'),
  valueSource: 'AVG',
} as const;

interface FakeStock {
  id: string;
  catalog_item_id: string;
  location_id: string;
  quantity_on_hand: Decimal;
  quantity_reserved: Decimal;
}

function fakeStock(
  id: string,
  catalogItemId: string,
  locationId: string,
  onHand = 10,
): FakeStock {
  return {
    id,
    catalog_item_id: catalogItemId,
    location_id: locationId,
    quantity_on_hand: new Decimal(onHand),
    quantity_reserved: new Decimal(0),
  };
}

interface FourEyesState {
  /** Completer of the count; null when the caller did not complete it. */
  completedByCaller?: boolean;
  fourEyes?: boolean;
  /** Counted quantity of the line (on hand is 10). */
  counted?: number;
  /** Books through the real ledger over a bin in this state. */
  realLedgerBin?: { is_active: boolean; deletedAt: Date | null };
  /** Overrides the default single counted line. */
  lines?: unknown[];
  /** Stock table behind inventoryStock.findMany and the FOR UPDATE query. */
  stocks?: FakeStock[];
  /** Runs when the later moves are read, to play a concurrent commit. */
  onMovesRead?: (stocks: FakeStock[]) => void;
  /** Thrown by the ledger, one per attempt, before it records anything. */
  ledgerErrors?: Error[];
  /** Staged reservations returned inside the posting transaction. */
  stagedQuantity?: number;
  /** Ledger moves returned by inventoryTransaction.findMany. */
  moves?: unknown[];
  /** Custom inventoryTransaction.findMany handler for multi-chunk tests. */
  movesFindMany?: (args: unknown) => Promise<unknown[]>;
  /** Stichtag of the count and lock date of the company. */
  effectiveDate?: string;
  lockDate?: string;
  closingDate?: string;
}

function buildHarness(
  costs: Map<string, typeof COST>,
  state: FourEyesState = {},
) {
  const calls: string[] = [];
  const ledgerRows: unknown[][] = [];
  const countArgs: unknown[] = [];
  const frozen: unknown[] = [];
  const record =
    (name: string, result: unknown = []) =>
    () => {
      calls.push(name);
      return Promise.resolve(result);
    };
  const line = {
    id: 'line-1',
    catalog_item_id: 'item-1',
    location_id: 'bin-1',
    catalog_item: { sku: 'SKU-1' },
    location: { code: 'BIN-1' },
    entries: [
      {
        quantity: new Decimal(state.counted ?? 8),
        ledger_seq_at_count: 5n,
        createdAt: new Date('2026-01-01T10:00:00Z'),
      },
    ],
  };
  const rawQueries: Array<{ sql: string; values: unknown[] }> = [];
  const stocks = state.stocks ?? [fakeStock('stock-1', 'item-1', 'bin-1')];
  const stockQueries: string[][] = [];
  const transitions: { data: Record<string, unknown> }[] = [];
  const dated = {
    effective_date: new Date(
      `${state.effectiveDate ?? '2026-12-31'}T00:00:00.000Z`,
    ),
    site: { legal_entity_id: 'le-1' },
  };
  const legalEntityFinanceSettings = {
    findFirst: record('lock-date', {
      lock_date: state.lockDate
        ? new Date(`${state.lockDate}T00:00:00.000Z`)
        : null,
      closing_date: state.closingDate
        ? new Date(`${state.closingDate}T00:00:00.000Z`)
        : null,
    }),
  };
  const tx = {
    legalEntityFinanceSettings,
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM sites')) {
        calls.push('site-lock');
        return Promise.resolve([{ id: 'site-1', is_active: true }]);
      }
      if (sql.includes('FROM finance_settings')) {
        calls.push('finance-lock');
        return Promise.resolve([]);
      }
      calls.push('stock-lock');
      rawQueries.push({ sql: strings.join('?'), values });
      const ids = new Set((values[2] as Prisma.Sql).values as string[]);
      return Promise.resolve(stocks.filter((row) => ids.has(row.id)));
    },
    financeSettings: {
      findFirst: record('settings', {
        inventory_count_four_eyes: state.fourEyes ?? false,
      }),
    },
    inventoryCount: {
      findFirst: (args: { where: { status?: string } }) => {
        if (!args.where.status) return Promise.resolve(dated);
        calls.push('completer');
        return Promise.resolve(state.completedByCaller ? { id: 'c' } : null);
      },
      updateMany: (args: { data: Record<string, unknown> }) => {
        calls.push('transition');
        transitions.push(args);
        return Promise.resolve({ count: 1 });
      },
      findFirstOrThrow: record('count', {
        count_number: 'IV-1',
        site_id: 'site-1',
      }),
    },
    inventoryCountItemValue: {
      createMany: (args: unknown) => {
        frozen.push(args);
        return Promise.resolve({ count: 1 });
      },
    },
    inventoryCountLine: {
      findMany: record('lines', state.lines ?? [line]),
    },
    inventoryStock: {
      findMany: ({
        where,
      }: {
        where: {
          catalog_item_id: { in: string[] };
          location_id: { in: string[] };
        };
      }) => {
        calls.push('stock-find');
        const items = new Set(where.catalog_item_id.in);
        const bins = new Set(where.location_id.in);
        stockQueries.push(where.catalog_item_id.in);
        return Promise.resolve(
          stocks.filter(
            (row) =>
              items.has(row.catalog_item_id) && bins.has(row.location_id),
          ),
        );
      },
      updateMany: record('stock-update-lock', { count: 1 }),
    },
    inventoryTransaction: {
      findMany:
        state.movesFindMany ??
        (() => {
          calls.push('moves');
          state.onMovesRead?.(stocks);
          return Promise.resolve(state.moves ?? []);
        }),
    },
    partsReservation: {
      findMany: () => {
        calls.push('staged');
        return Promise.resolve(
          state.stagedQuantity
            ? [
                {
                  quantity_staged: new Decimal(state.stagedQuantity),
                  workshop_task_line_item: {
                    catalog_item_id: 'item-1',
                    workshop_task: {
                      workshop_order: { staging_location_id: 'bin-1' },
                    },
                  },
                },
              ]
            : [],
        );
      },
    },
    storageLocation: {
      findMany: () =>
        Promise.resolve([
          {
            id: 'bin-1',
            site_id: 'site-1',
            type: 'bin',
            ...state.realLedgerBin,
          },
        ]),
    },
  };
  const realLedger = new LedgerService(
    {} as never,
    { getTenantId: () => Promise.resolve('t-1') } as never,
    { listAuthorizedSiteIds: () => Promise.resolve(['site-1']) } as never,
    {} as never,
  );
  const service = new InventoryCountPostingService(
    {
      ...tx,
      inventoryCount: {
        ...tx.inventoryCount,
        findFirst: record('preview-count', {
          status: 'COMPLETED',
          ...dated,
        }),
      },
      inventoryTransaction: {
        ...tx.inventoryTransaction,
        count: (args: unknown) => {
          countArgs.push(args);
          return Promise.resolve(3);
        },
      },
      $transaction: (fn: (client: unknown) => Promise<void>) => fn(tx),
    } as never,
    (state.realLedgerBin
      ? realLedger
      : {
          recordTransactions: (rows: unknown[]) => {
            calls.push('ledger');
            const error = state.ledgerErrors?.shift();
            if (error) {
              return Promise.reject(error);
            }
            ledgerRows.push(rows);
            return Promise.resolve([]);
          },
        }) as never,
    { recordTenantMutation: record('audit') } as never,
    { lockForCostDecision: record('valuation-lock') } as never,
    { resolve: record('cost', costs) } as never,
  );
  return {
    service,
    calls,
    ledgerRows,
    countArgs,
    rawQueries,
    stockQueries,
    frozen,
    transitions,
  };
}

function uniqueConflict(modelName: string) {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { modelName },
  });
}

describe('InventoryCountPostingService', () => {
  it('AUT-3154: restarts when a concurrent move inserted the stock row the ledger was about to create', async () => {
    const { service, calls, ledgerRows } = buildHarness(
      new Map([['item-1', COST]]),
      { ledgerErrors: [uniqueConflict('InventoryStock')] },
    );

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(calls.filter((name) => name === 'ledger')).toHaveLength(2);
    expect(ledgerRows).toHaveLength(1);
  });

  it('AUT-3154: does not restart on a unique conflict of another table', async () => {
    const conflict = uniqueConflict('InventoryTransaction');
    const { service, calls } = buildHarness(new Map([['item-1', COST]]), {
      ledgerErrors: [conflict],
    });

    await expect(
      service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1'),
    ).rejects.toBe(conflict);
    expect(calls.filter((name) => name === 'ledger')).toHaveLength(1);
  });

  it('locks valuation rows before stock rows, and reads only after both', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]));

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    const order = (name: string) => calls.indexOf(name);
    expect(order('valuation-lock')).toBeGreaterThan(-1);
    expect(order('valuation-lock')).toBeLessThan(order('stock-lock'));
    expect(order('stock-lock')).toBeLessThan(order('moves'));
    // The locked rows are the on-hand: no second, unlocked read.
    expect(calls.filter((name) => name === 'stock-find')).toHaveLength(1);
    expect(order('moves')).toBeLessThan(order('ledger'));
  });

  describe('posting date (AUT-4893)', () => {
    const access = { tenantId: 't-1', siteId: 'site-1' };
    const at = (now: string) =>
      vi.useFakeTimers({ now: new Date(now), toNotFake: ['nextTick'] });
    afterEach(() => vi.useRealTimers());

    it.each([
      ['COUNT_DATE', '2026-12-31', '2026-12-31'],
      ['TODAY', '2026-12-31', '2027-01-05'],
      [undefined, '2026-12-31', '2027-01-05'],
      // A count date ahead is booked today, never in the future.
      ['COUNT_DATE', '2027-01-31', '2027-01-05'],
    ] as const)(
      'books %s of a count for %s on %s',
      async (day, effectiveDate, expected) => {
        // 23:30 UTC on the 4th is already the 5th in Vienna.
        at('2027-01-04T23:30:00.000Z');
        const { service, ledgerRows, transitions } = buildHarness(
          new Map([['item-1', COST]]),
          { effectiveDate },
        );

        await service.post(access, 'count-1', 'u-1', [], day);

        const postingDate = new Date(`${expected}T00:00:00.000Z`);
        // Quantity and value do not depend on the day.
        expect(ledgerRows[0]).toEqual([
          expect.objectContaining({
            postingDate,
            quantity: new Decimal(-2),
            costBasis: COST.unitCost,
          }),
        ]);
        expect(transitions[0].data).toMatchObject({
          posting_date: postingDate,
          posted_at: new Date('2027-01-04T23:30:00.000Z'),
        });
      },
    );

    it('refuses the count date in a locked month and still books today', async () => {
      at('2027-01-05T10:00:00.000Z');
      const { service, calls, ledgerRows } = buildHarness(
        new Map([['item-1', COST]]),
        { lockDate: '2026-12-31' },
      );

      await expect(
        service.post(access, 'count-1', 'u-1', [], 'COUNT_DATE'),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-12-31' },
      });
      expect(calls).not.toContain('transition');

      await service.post(access, 'count-1', 'u-1', [], 'TODAY');
      expect(ledgerRows).toHaveLength(1);
    });

    it('offers and books the count date of a month in closing only with the permission (AUT-4900)', async () => {
      at('2027-01-05T10:00:00.000Z');
      const harness = () =>
        buildHarness(new Map([['item-1', COST]]), {
          closingDate: '2026-12-31',
        });
      const post = ({ service }: ReturnType<typeof harness>) =>
        service.post(access, 'count-1', 'u-1', [], 'COUNT_DATE');

      const refused = harness();
      await asMember('SALES', async () => {
        await expect(
          refused.service.preview(access, 'count-1'),
        ).resolves.toMatchObject({
          countDateBookable: false,
          countDateLockedUntil: '2026-12-31',
        });
        await expect(post(refused)).rejects.toMatchObject(
          refusedInClosing('2026-12-31'),
        );
      });
      expect(refused.ledgerRows).toHaveLength(0);

      const allowed = harness();
      await asMember('ADMIN', () => post(allowed));
      expect(allowed.ledgerRows).toHaveLength(1);
    });

    it('holds the finance settings before it reads the lock date and books', async () => {
      const { service, calls } = buildHarness(new Map([['item-1', COST]]));

      await service.post(access, 'count-1', 'u-1');

      expect(
        calls.filter((name) =>
          ['site-lock', 'finance-lock', 'lock-date', 'ledger'].includes(name),
        ),
      ).toEqual(['site-lock', 'finance-lock', 'lock-date', 'ledger']);
    });

    it.each([
      ['open', undefined, '2026-12-31', true, null],
      ['locked', '2026-12-31', '2026-12-31', false, '2026-12-31'],
      ['today', undefined, '2027-01-05', false, null],
      ['ahead', undefined, '2027-02-01', false, null],
    ])(
      'previews whether a count date that is %s can be chosen',
      async (_name, lockDate, effectiveDate, bookable, lockedUntil) => {
        at('2027-01-05T10:00:00.000Z');
        const { service } = buildHarness(new Map([['item-1', COST]]), {
          lockDate,
          effectiveDate,
        });

        expect(await service.preview(access, 'count-1')).toMatchObject({
          countDateBookable: bookable,
          countDateLockedUntil: lockedUntil,
        });
      },
    );
  });

  it('AUT-2113: books each difference with the resolved cost and its source', async () => {
    const { service, ledgerRows } = buildHarness(new Map([['item-1', COST]]));

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(ledgerRows[0]).toEqual([
      expect.objectContaining({
        itemId: 'item-1',
        quantity: new Decimal(-2),
        costBasis: COST.unitCost,
        valueSource: 'AVG',
      }),
    ]);
  });

  it('AUT-2113: refuses with INVENTORY_COUNT_POSTING_NO_VALUATION and books nothing without a valuation basis', async () => {
    const { service, calls } = buildHarness(new Map());

    await expect(
      service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVENTORY_COUNT_POSTING_NO_VALUATION',
        sku: 'SKU-1',
        locationCode: 'BIN-1',
      }),
    });
    expect(calls).not.toContain('ledger');
  });

  it('AUT-2122: refuses with INVENTORY_COUNT_FOUR_EYES_REQUIRED when the completer posts under the four-eyes rule', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]), {
      completedByCaller: true,
      fourEyes: true,
    });

    await expect(
      service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVENTORY_COUNT_FOUR_EYES_REQUIRED',
      }),
    });
    expect(calls).not.toContain('transition');
    expect(calls).not.toContain('ledger');
  });

  it('AUT-2122: lets the completer post while the four-eyes rule is off', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]), {
      completedByCaller: true,
      fourEyes: false,
    });

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(calls).toContain('ledger');
  });

  it('AUT-2122: lets a second person post under the four-eyes rule', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]), {
      completedByCaller: false,
      fourEyes: true,
    });

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-2');

    expect(calls).toContain('ledger');
  });

  it('AUT-2126: preview names the Stichtag and counts the site movements after that day', async () => {
    const { service, countArgs } = buildHarness(new Map([['item-1', COST]]));

    const preview = await service.preview(
      { tenantId: 't-1', siteId: 'site-1' },
      'count-1',
    );

    expect(preview.effectiveDate).toBe('2026-12-31');
    expect(preview.movementsSinceEffectiveDate).toBe(3);
    expect(countArgs[0]).toEqual({
      where: {
        tenant_id: 't-1',
        site_id: 'site-1',
        createdAt: { gte: new Date('2027-01-01T00:00:00.000Z') },
      },
    });
  });

  it.each([
    ['deactivated', { is_active: false, deletedAt: null }],
    ['deleted', { is_active: true, deletedAt: new Date() }],
  ])(
    'AUT-2555: refuses with 409 LOCATION_INACTIVE when a count would add stock to a %s bin',
    async (_name, realLedgerBin) => {
      const { service } = buildHarness(new Map([['item-1', COST]]), {
        counted: 12,
        realLedgerBin,
      });

      await expect(
        service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1'),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'LOCATION_INACTIVE' },
      });
    },
  );

  it('AUT-3164: fixes the unit value on the counted lines, also for a line without a difference', async () => {
    const { service, frozen } = buildHarness(new Map([['item-1', COST]]), {
      counted: 10,
    });

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(frozen).toEqual([
      {
        data: [
          {
            tenant_id: 't-1',
            count_id: 'count-1',
            catalog_item_id: 'item-1',
            unit_value: COST.unitCost,
            value_source: COST.valueSource,
          },
        ],
      },
    ]);
  });

  it('AUT-3154: locks stock rows via tenant-scoped SELECT ... ORDER BY id FOR UPDATE without updateMany', async () => {
    const { service, calls, rawQueries } = buildHarness(
      new Map([['item-1', COST]]),
    );

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(calls).not.toContain('stock-update-lock');
    expect(rawQueries).toHaveLength(1);
    expect(rawQueries[0].sql).toContain('FROM inventory_stocks');
    expect(rawQueries[0].sql).toContain('tenant_id =');
    expect(rawQueries[0].sql).toContain('site_id =');
    expect(rawQueries[0].sql).toContain('ORDER BY id');
    expect(rawQueries[0].sql).toContain('FOR UPDATE');
    expect(rawQueries[0].values[0]).toBe('t-1');
    expect(rawQueries[0].values[1]).toBe('site-1');
  });

  it('AUT-3154: chunks stock queries and locks ids in ascending order across chunks for >2,000 lines', async () => {
    const lineCount = 2_500;
    const manyLines = Array.from({ length: lineCount }, (_, index) => ({
      id: `line-${index}`,
      catalog_item_id: `item-${index}`,
      location_id: 'bin-1',
      catalog_item: { sku: `SKU-${index}` },
      location: { code: 'BIN-1' },
      entries: [{ quantity: new Decimal(10), ledger_seq_at_count: 5n }],
    }));
    const { service, rawQueries, stockQueries } = buildHarness(new Map(), {
      lines: manyLines,
      stocks: manyLines
        .map((line, index) =>
          fakeStock(
            `stock-${String(index).padStart(4, '0')}`,
            line.catalog_item_id,
            'bin-1',
          ),
        )
        .reverse(),
    });

    await service.post(
      { tenantId: 't-1', siteId: 'site-1' },
      'count-big',
      'u-1',
    );

    // 2,500 items => 2 IN chunks for the lock-id lookup, no unlocked re-read
    expect(stockQueries.map((ids) => ids.length)).toEqual([2000, 500]);
    // 2,500 stock ids => 2 FOR UPDATE chunks (2,000 + 500) in ascending id order
    expect(rawQueries).toHaveLength(2);
    expect(rawQueries[0].values[0]).toBe('t-1');
    expect(rawQueries[0].values[1]).toBe('site-1');

    const chunk1Ids = (rawQueries[0].values[2] as Prisma.Sql)
      .values as string[];
    const chunk2Ids = (rawQueries[1].values[2] as Prisma.Sql)
      .values as string[];
    expect(chunk1Ids).toHaveLength(2_000);
    expect(chunk2Ids).toHaveLength(500);
    expect(chunk1Ids).toEqual([...chunk1Ids].sort());
    expect(chunk2Ids).toEqual([...chunk2Ids].sort());
    expect(chunk1Ids[chunk1Ids.length - 1] < chunk2Ids[0]).toBe(true);
  });

  it('AUT-3154: locks only the counted item/bin pairs, not the whole items x bins product', async () => {
    const lines = [0, 1].map((index) => ({
      id: `line-${index}`,
      catalog_item_id: `item-${index}`,
      location_id: `bin-${index}`,
      catalog_item: { sku: `SKU-${index}` },
      location: { code: `BIN-${index}` },
      entries: [{ quantity: new Decimal(10), ledger_seq_at_count: 5n }],
    }));
    const { service, rawQueries } = buildHarness(new Map(), {
      lines,
      stocks: [
        fakeStock('stock-a', 'item-0', 'bin-0'),
        fakeStock('stock-b', 'item-0', 'bin-1'),
        fakeStock('stock-c', 'item-1', 'bin-1'),
      ],
    });

    await service.post(
      { tenantId: 't-1', siteId: 'site-1' },
      'count-multi-bin',
      'u-1',
    );

    expect((rawQueries[0].values[2] as Prisma.Sql).values).toEqual([
      'stock-a',
      'stock-c',
    ]);
  });

  it('AUT-3154: starts over when a counted bin gets a stock row posting had not locked', async () => {
    const lines = ['bin-1', 'bin-2'].map((bin, index) => ({
      id: `line-${index}`,
      catalog_item_id: 'item-1',
      location_id: bin,
      catalog_item: { sku: 'SKU-1' },
      location: { code: bin },
      entries: [
        {
          quantity: new Decimal(index === 0 ? 10 : 0),
          ledger_seq_at_count: 5n,
          createdAt: new Date('2026-01-01T10:00:00Z'),
        },
      ],
    }));
    let arrived = false;
    const moves: unknown[] = [];
    const { service, rawQueries, ledgerRows } = buildHarness(
      new Map([['item-1', COST]]),
      {
        lines,
        moves,
        onMovesRead: (stocks) => {
          if (arrived) return;
          arrived = true;
          stocks.push(fakeStock('stock-2', 'item-1', 'bin-2', 5));
          moves.push({
            item_id: 'item-1',
            location_id: 'bin-2',
            seq: 6n,
            quantity: new Decimal(5),
            reason: null,
            reference_id: null,
            createdAt: new Date('2026-01-01T11:00:00Z'),
          });
        },
      },
    );

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect((rawQueries[1].values[2] as Prisma.Sql).values).toEqual([
      'stock-1',
      'stock-2',
    ]);
    // The moved quantity is not booked again.
    expect(ledgerRows).toEqual([[]]);
  });

  it('AUT-3153: refuses with INVENTORY_COUNT_POSTING_BELOW_RESERVED when posting would drop below staged quantity', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]), {
      counted: 8,
      stagedQuantity: 9,
    });

    await expect(
      service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1'),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: 'INVENTORY_COUNT_POSTING_BELOW_RESERVED',
        sku: 'SKU-1',
        locationCode: 'BIN-1',
      }),
    });
    expect(calls).toContain('staged');
    expect(calls).not.toContain('ledger');
  });

  it('AUT-3156: lineStates returns onHandAtCount, difference, and movedBetweenCountAndEntry during COUNTING', async () => {
    const { service } = buildHarness(new Map([['item-1', COST]]), {
      counted: 11,
      moves: [
        {
          item_id: 'item-1',
          location_id: 'bin-1',
          seq: 6n,
          quantity: new Decimal(-1),
          reason: 'SHRINKAGE',
          reference_id: null,
          createdAt: new Date('2026-01-01T09:30:00Z'),
        },
      ],
    });

    const states = await service.lineStates(
      { tenantId: 't-1', siteId: 'site-1' },
      'count-1',
      'COUNTING',
      'IV-1',
    );
    const state = states.get('line-1');
    expect(state?.onHandAtCount.toString()).toBe('11');
    expect(state?.difference.toString()).toBe('0');
    expect(state?.movedBetweenCountAndEntry?.toString()).toBe('-1');
  });

  it('AUT-3154: reads later moves in item chunks and keeps the backdated movement figures', async () => {
    const manyLines = Array.from({ length: 2_500 }, (_, index) => ({
      id: `line-${index}`,
      catalog_item_id: `item-${index}`,
      location_id: 'bin-1',
      catalog_item: { sku: `SKU-${index}` },
      location: { code: 'BIN-1' },
      entries: [
        {
          quantity: new Decimal(1),
          ledger_seq_at_count: 5n,
          createdAt: new Date('2026-01-01T10:00:00Z'),
        },
      ],
    }));
    const moveQueries: unknown[] = [];
    const { service } = buildHarness(new Map(), {
      lines: manyLines,
      movesFindMany: (args) => {
        moveQueries.push(args);
        const { where } = args as { where: { item_id: { in: string[] } } };
        return Promise.resolve(
          where.item_id.in.includes('item-2400')
            ? [
                {
                  item_id: 'item-2400',
                  location_id: 'bin-1',
                  seq: 6n,
                  quantity: new Decimal(-1),
                  reason: 'SHRINKAGE',
                  reference_id: null,
                  createdAt: new Date('2026-01-01T09:30:00Z'),
                },
              ]
            : [],
        );
      },
    });

    const states = await service.lineStates(
      { tenantId: 't-1', siteId: 'site-1' },
      'count-big',
      'COUNTING',
      'IV-1',
    );

    expect(moveQueries).toHaveLength(2);
    expect(moveQueries[1]).toMatchObject({
      where: {
        tenant_id: 't-1',
        site_id: 'site-1',
        location_id: { in: ['bin-1'] },
        seq: { gt: 5n },
      },
      select: { createdAt: true },
    });
    const state = states.get('line-2400');
    expect(state?.onHandAtCount.toString()).toBe('1');
    expect(state?.movedBetweenCountAndEntry?.toString()).toBe('-1');
  });

  it('AUT-3164: writes 4100 distinct unit values in three inserts', async () => {
    const costs = new Map(
      Array.from({ length: 4100 }, (_, index) => [
        index === 0 ? 'item-1' : `item-${index + 1}`,
        { ...COST, unitCost: COST.unitCost.add(index) },
      ]),
    );
    const { service, frozen } = buildHarness(costs, { counted: 10 });

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    expect(frozen).toHaveLength(3);
  });
});
