import { Prisma } from '@prisma/client';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';
import { LedgerService } from '../inventory/ledger.service.js';

import Decimal = Prisma.Decimal;

const COST = {
  unitCost: new Decimal('4.5'),
  valueSource: 'AVG',
} as const;

interface FourEyesState {
  /** Completer of the count; null when the caller did not complete it. */
  completedByCaller?: boolean;
  fourEyes?: boolean;
  /** Counted quantity of the line (on hand is 10). */
  counted?: number;
  /** Books through the real ledger over a bin in this state. */
  realLedgerBin?: { is_active: boolean; deletedAt: Date | null };
  /** Staged reservations returned inside the posting transaction. */
  stagedQuantity?: number;
}

function buildHarness(
  costs: Map<string, typeof COST>,
  state: FourEyesState = {},
) {
  const calls: string[] = [];
  const ledgerRows: unknown[][] = [];
  const countArgs: unknown[] = [];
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
  const tx = {
    financeSettings: {
      findFirst: record('settings', {
        inventory_count_four_eyes: state.fourEyes ?? false,
      }),
    },
    inventoryCount: {
      findFirst: record(
        'completer',
        state.completedByCaller ? { id: 'c' } : null,
      ),
      updateMany: record('transition', { count: 1 }),
      findFirstOrThrow: record('count', {
        count_number: 'IV-1',
        site_id: 'site-1',
      }),
    },
    inventoryCountLine: { findMany: record('lines', [line]) },
    inventoryStock: {
      findMany: (args: { select?: unknown }) => {
        calls.push(args.select ? 'stock-lock-ids' : 'stock-read');
        return Promise.resolve(
          args.select
            ? [{ id: 'stock-1' }]
            : [
                {
                  catalog_item_id: 'item-1',
                  location_id: 'bin-1',
                  quantity_on_hand: new Decimal(10),
                  quantity_reserved: new Decimal(0),
                },
              ],
        );
      },
      updateMany: record('stock-lock', { count: 1 }),
    },
    inventoryTransaction: { findMany: record('moves') },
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
          effective_date: new Date('2026-12-31T00:00:00.000Z'),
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
            ledgerRows.push(rows);
            return Promise.resolve([]);
          },
        }) as never,
    { recordTenantMutation: record('audit') } as never,
    { lockForCostDecision: record('valuation-lock') } as never,
    { resolve: record('cost', costs) } as never,
  );
  return { service, calls, ledgerRows, countArgs };
}

describe('InventoryCountPostingService', () => {
  it('locks valuation rows before stock rows, and reads only after both', async () => {
    const { service, calls } = buildHarness(new Map([['item-1', COST]]));

    await service.post({ tenantId: 't-1', siteId: 'site-1' }, 'count-1', 'u-1');

    const order = (name: string) => calls.indexOf(name);
    expect(order('valuation-lock')).toBeGreaterThan(-1);
    expect(order('valuation-lock')).toBeLessThan(order('stock-lock'));
    expect(order('stock-lock')).toBeLessThan(order('stock-read'));
    expect(order('stock-read')).toBeLessThan(order('moves'));
    expect(order('moves')).toBeLessThan(order('ledger'));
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
    });
    const prisma = (service as unknown as {
      prisma: {
        inventoryTransaction: {
          findMany: () => Promise<unknown[]>;
        };
      };
    }).prisma;
    prisma.inventoryTransaction.findMany = () =>
      Promise.resolve([
        {
          item_id: 'item-1',
          location_id: 'bin-1',
          seq: 6n,
          quantity: new Decimal(-1),
          reason: 'SHRINKAGE',
          reference_id: null,
          createdAt: new Date('2026-01-01T09:30:00Z'),
        },
      ]);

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
});
