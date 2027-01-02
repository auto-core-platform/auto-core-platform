import { Prisma, type TransactionType } from '@prisma/client';
import { DryRunStorage } from '../src/dry-run/dry-run.storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ReadDbService } from '../src/prisma/read-db/read-db.service.js';
import { loadPartsTurnover } from '../src/workshop/workshop-kpi-parts-turnover.js';
import { localDateStartUtc } from '../src/workshop/workshop-kpi-reports.math.js';
import { addIsoDays } from '../src/workshop/workshop-planner.time.js';
import { partsTurnoverOracle } from './support/parts-turnover-oracle.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';

type Booking = {
  item: string;
  quantity: number;
  type: TransactionType;
  at: Date;
  bin?: number;
  cost?: number | string | null;
  reference_id?: string;
  movement_group_id?: string;
  reversal_of_transaction_id?: string;
  id?: string;
};

/** Small repeatable random numbers, so that a failure can be run again. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  return {
    chance: (share: number) => next() < share,
    below: (limit: number) => Math.floor(next() * limit),
    pick: <T>(values: readonly T[]) =>
      values[Math.floor(next() * values.length)],
  };
}

/** Dates are fixed: the report reads only its range, never today. They include the clock changes of 2026. */
describe('Parts turnover on PostgreSQL (e2e)', () => {
  const prisma = new PrismaService({ emitEntityUpdated: () => undefined });
  const readDb = new ReadDbService(prisma);
  const tenantIds: string[] = [];
  let tenantId: string;
  let otherTenantId: string;

  async function createSite(tenant: string, timeZone: string) {
    return runWithTenantContext(tenant, async () => {
      const entity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant },
        select: { id: true },
      });
      const site = await prisma.site.create({
        data: {
          tenant_id: tenant,
          legal_entity_id: entity.id,
          code: crypto.randomUUID().slice(0, 8),
          name: 'Turnover',
          timezone: timeZone,
        },
      });
      const bins: string[] = [];
      for (const number of [0, 1, 2]) {
        const bin = await prisma.storageLocation.create({
          data: {
            tenant_id: tenant,
            site_id: site.id,
            code: `B${number}`,
            name: `B${number}`,
            type: 'bin',
          },
        });
        bins.push(bin.id);
      }
      const prefix = site.id.slice(0, 8);
      const items = new Map<string, string>();
      return {
        tenantId: tenant,
        siteId: site.id,
        timeZone,
        itemId: (sku: string) => items.get(sku)!,
        sku: (sku: string) => `${prefix}-${sku}`,
        async book(
          bookings: Booking[],
          client: Prisma.TransactionClient = prisma,
        ) {
          for (const sku of new Set(bookings.map((booking) => booking.item))) {
            if (items.has(sku)) continue;
            const item = await client.catalogItem.create({
              data: {
                tenant_id: tenant,
                sku: `${prefix}-${sku}`,
                name: sku,
                retail_price: 1,
              },
            });
            items.set(sku, item.id);
          }
          await client.inventoryTransaction.createMany({
            data: bookings.map(({ item, at, bin, cost, ...booking }) => ({
              ...booking,
              tenant_id: tenant,
              site_id: site.id,
              item_id: items.get(item)!,
              location_id: bins[bin ?? 0],
              cost_basis: cost === undefined ? 10 : cost,
              createdAt: at,
            })),
          });
        },
      };
    });
  }
  type TestSite = Awaited<ReturnType<typeof createSite>>;

  const load = (
    site: TestSite,
    from: string,
    to: string,
    tenant = site.tenantId,
  ) =>
    loadPartsTurnover(prisma, readDb, tenant, {
      siteId: site.siteId,
      from,
      to,
      timeZone: site.timeZone,
      rangeStart: localDateStartUtc(from, site.timeZone),
      rangeEnd: localDateStartUtc(addIsoDays(to, 1), site.timeZone),
    });
  const report = (site: TestSite, from: string, to: string) =>
    runWithTenantContext(site.tenantId, () => load(site, from, to));

  /** Books in a new site and returns the report; the site is in Vienna. */
  async function reportOf(bookings: Booking[], from: string, to: string) {
    const site = await createSite(tenantId, 'Europe/Vienna');
    await runWithTenantContext(tenantId, () => site.book(bookings));
    return { site, result: await report(site, from, to) };
  }

  async function oracle(site: TestSite, from: string, to: string) {
    const scope = { tenant_id: site.tenantId, site_id: site.siteId };
    return runWithTenantContext(site.tenantId, async () =>
      partsTurnoverOracle({
        ledger: await prisma.inventoryTransaction.findMany({
          where: scope,
          orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        }),
        catalog: await prisma.catalogItem.findMany({
          where: { tenant_id: site.tenantId },
          select: { id: true, sku: true, name: true },
        }),
        historyRows: await prisma.catalogItemSiteHistory.findMany({
          where: scope,
        }),
        monthlyPartIds: (
          await prisma.catalogItemMonthlyHistory.findMany({ where: scope })
        ).map((row) => row.catalog_item_id),
        from,
        to,
        timeZone: site.timeZone,
      }),
    );
  }

  const receipt = (item: string, quantity: number, day: string): Booking => ({
    item,
    quantity,
    type: 'PURCHASE_RECEIPT',
    at: new Date(`${day}T08:00:00.000Z`),
  });
  const booking = (
    type: TransactionType,
    item: string,
    quantity: number,
    day: string,
    rest: Partial<Booking> = {},
  ): Booking => ({ ...receipt(item, quantity, day), type, ...rest });

  beforeAll(async () => {
    for (const name of ['turnover', 'turnover-other']) {
      tenantIds.push((await createTestTenant(prisma, name)).tenantId);
    }
    [tenantId, otherTenantId] = tenantIds;
  });

  afterAll(async () => {
    for (const id of tenantIds) await cleanupTestTenantGraph(prisma, id);
    await prisma.onApplicationShutdown();
  });

  describe('figures', () => {
    it('splits the issued cost into workshop and counter and ignores transfers and adjustments', async () => {
      const { result } = await reportOf(
        [
          receipt('wiper', 10, '2026-01-01'),
          booking('SALE_ISSUE', 'wiper', -2, '2026-01-10'),
          receipt('filter', 10, '2026-01-01'),
          booking('WORKSHOP_CONSUMPTION', 'filter', -1, '2026-01-11'),
          booking('TRANSFER_OUT', 'filter', -3, '2026-01-12'),
          booking('ADJUSTMENT', 'filter', -1, '2026-01-13'),
          booking('SALE_ISSUE', 'wiper', -1, '2026-02-01'),
        ],
        '2026-01-01',
        '2026-01-31',
      );
      expect(result).toMatchObject({
        issued_cost: '30.00',
        workshop_issued_cost: '10.00',
        counter_issued_cost: '20.00',
        slow_movers: [],
      });
    });

    it('takes an undone issue and a return before billing out of the cost again (AUT-4681, AUT-4534)', async () => {
      const cost = '4.50';
      const { result } = await reportOf(
        [
          { ...receipt('filter', 10, '2026-01-01'), cost },
          booking('SALE_ISSUE', 'filter', -4, '2026-01-02', { cost }),
          booking('SALE_ISSUE', 'filter', 1, '2026-01-03', { cost }),
          booking('SALE_ISSUE', 'filter', 1, '2026-01-04', { cost, bin: 1 }),
          booking('WORKSHOP_CONSUMPTION', 'filter', -1, '2026-01-05', { cost }),
          booking('WORKSHOP_CONSUMPTION', 'filter', 1, '2026-01-05', { cost }),
        ],
        '2026-01-01',
        '2026-01-05',
      );
      // Stock value per day: 45, 27, 31.50, 36, 36.
      expect(result).toMatchObject({
        issued_cost: '9.00',
        workshop_issued_cost: '0.00',
        counter_issued_cost: '9.00',
        average_stock_value: '35.10',
        turnover: '0.26',
        unvalued_stock_item_count: 0,
      });
    });

    it('leaves out the average when stock had no value on one day only, and counts the parts at the end', async () => {
      const { site, result } = await reportOf(
        [
          receipt('valued', 1, '2026-01-01'),
          { ...receipt('sold', 1, '2026-01-02'), cost: null },
          booking('SALE_ISSUE', 'sold', -1, '2026-01-03', { cost: null }),
        ],
        '2026-01-01',
        '2026-01-04',
      );
      expect(result).toMatchObject({
        average_stock_value: null,
        turnover: null,
        unvalued_stock_item_count: 0,
      });
      expect(await report(site, '2026-01-01', '2026-01-02')).toMatchObject({
        average_stock_value: null,
        unvalued_stock_item_count: 1,
      });
      expect(await report(site, '2026-01-03', '2026-01-04')).toMatchObject({
        average_stock_value: '10.00',
      });
    });

    it('reports zeros for a site without bookings', async () => {
      const site = await createSite(tenantId, 'Europe/Vienna');
      expect(await report(site, '2026-01-01', '2026-01-31')).toEqual({
        issued_cost: '0.00',
        workshop_issued_cost: '0.00',
        counter_issued_cost: '0.00',
        average_stock_value: '0.00',
        turnover: null,
        unvalued_stock_item_count: 0,
        slow_movers: [],
      });
    });
  });

  describe('slow movers', () => {
    it('lists mixed cost stock with its exact value and last receipt', async () => {
      const { site, result } = await reportOf(
        [
          receipt('mixed', 1, '2025-09-01'),
          { ...receipt('mixed', 1, '2025-09-02'), cost: 20 },
          receipt('fresh', 1, '2026-01-02'),
        ],
        '2026-01-01',
        '2026-01-03',
      );
      expect(result.slow_movers).toEqual([
        {
          catalog_item_id: site.itemId('mixed'),
          sku: site.sku('mixed'),
          name: 'mixed',
          quantity_on_hand: '2.000',
          stock_value: '30.00',
          days_since_last_issue: null,
          last_issue_unknown: false,
          last_receipt_date: '2025-09-02',
        },
      ]);
    });

    it('counts a counter sale as issue, a transfer not', async () => {
      const { result } = await reportOf(
        [
          receipt('old', 5, '2025-01-01'),
          booking('SALE_ISSUE', 'old', -1, '2025-02-01'),
          receipt('idle', 5, '2025-01-01'),
          booking('TRANSFER_OUT', 'idle', -1, '2026-01-20'),
          receipt('sold', 5, '2025-01-01'),
          booking('SALE_ISSUE', 'sold', -1, '2026-01-20'),
        ],
        '2026-01-01',
        '2026-01-31',
      );
      expect(
        result.slow_movers.map((row) => [row.name, row.days_since_last_issue]),
      ).toEqual([
        ['old', 364],
        ['idle', null],
      ]);
    });

    it.each<[string, Booking[], string[]]>([
      [
        'a bin move',
        [
          booking('TRANSFER_OUT', 'old', -1, '2026-01-02', {
            reference_id: 'MOVE-1',
            movement_group_id: 'MOVE-1',
          }),
          booking('TRANSFER_IN', 'old', 1, '2026-01-02', {
            reference_id: 'MOVE-1',
            movement_group_id: 'MOVE-1',
            bin: 1,
          }),
        ],
        ['old'],
      ],
      [
        'a pick into a tote and its release',
        [
          booking('TRANSFER_OUT', 'old', -1, '2026-01-02', {
            reference_id: 'WO-RELEASE-1',
          }),
          booking('TRANSFER_IN', 'old', 1, '2026-01-02', {
            reference_id: 'WO-RELEASE-1',
            bin: 1,
          }),
        ],
        ['old'],
      ],
      [
        'a positive adjustment',
        [booking('ADJUSTMENT', 'old', 1, '2026-01-02')],
        ['old'],
      ],
      [
        'a transfer from another site',
        [
          booking('TRANSFER_IN', 'old', 1, '2026-01-02', {
            reference_id: 'XFER-1',
          }),
          // The same reference on another part is no twin.
          booking('TRANSFER_OUT', 'other', -1, '2026-01-02', {
            reference_id: 'XFER-1',
          }),
        ],
        [],
      ],
    ])(
      'handles %s as the shared rule says',
      async (_name, bookings, expected) => {
        const { result } = await reportOf(
          [receipt('old', 1, '2025-09-01'), ...bookings],
          '2026-01-01',
          '2026-01-03',
        );
        expect(result.slow_movers.map((row) => row.name)).toEqual(expected);
      },
    );

    it('reads the history from before ACP of this site only (AUT-4904)', async () => {
      const { site } = await reportOf(
        [
          receipt('months', 1, '2025-01-02'),
          booking('INITIAL_BALANCE', 'old', 1, '2026-01-02'),
        ],
        '2026-01-01',
        '2026-01-03',
      );
      const otherSite = await createSite(tenantId, 'Europe/Vienna');
      await runWithTenantContext(tenantId, async () => {
        const old = {
          tenant_id: tenantId,
          catalog_item_id: site.itemId('old'),
        };
        await prisma.catalogItemSiteHistory.createMany({
          data: [
            {
              ...old,
              site_id: site.siteId,
              last_issue_date: new Date('2025-01-03'),
            },
            {
              ...old,
              site_id: otherSite.siteId,
              last_issue_date: new Date('2026-01-02'),
            },
          ],
        });
        await prisma.catalogItemMonthlyHistory.create({
          data: {
            tenant_id: tenantId,
            site_id: site.siteId,
            catalog_item_id: site.itemId('months'),
            month: new Date('2024-01-01'),
            quantity: 1,
          },
        });
      });
      expect(
        (await report(site, '2026-01-01', '2026-01-03')).slow_movers,
      ).toEqual([
        expect.objectContaining({
          name: 'old',
          quantity_on_hand: '1.000',
          stock_value: '10.00',
          days_since_last_issue: 365,
          last_issue_unknown: false,
          last_receipt_date: null,
        }),
        expect.objectContaining({
          name: 'months',
          days_since_last_issue: null,
          last_issue_unknown: true,
        }),
      ]);
    });
  });

  describe('scope', () => {
    let site: TestSite;
    let foreignSite: TestSite;

    beforeAll(async () => {
      site = await createSite(tenantId, 'Europe/Vienna');
      foreignSite = await createSite(otherTenantId, 'Europe/Vienna');
      const secondSite = await createSite(tenantId, 'Europe/Vienna');
      for (const [target, quantity] of [
        [site, 2],
        [secondSite, 30],
        [foreignSite, 500],
      ] as const) {
        await runWithTenantContext(target.tenantId, () =>
          target.book([
            receipt('part', quantity, '2025-01-01'),
            booking('SALE_ISSUE', 'part', -1, '2026-01-02'),
          ]),
        );
      }
    });

    it('shows each tenant its own site only', async () => {
      const from = '2026-01-01';
      expect(await report(site, from, from)).toMatchObject({
        average_stock_value: '20.00',
        issued_cost: '0.00',
      });
      expect(await report(foreignSite, from, '2026-01-02')).toMatchObject({
        average_stock_value: '4995.00',
        issued_cost: '10.00',
      });
    });

    it('finds nothing in a site of another tenant, even with its tenant id as argument', async () => {
      const result = await runWithTenantContext(tenantId, () =>
        load(foreignSite, '2026-01-01', '2026-01-02', tenantId),
      );
      expect(result).toMatchObject({
        average_stock_value: '0.00',
        issued_cost: '0.00',
        slow_movers: [],
      });
      const foreignRows = await runWithTenantContext(tenantId, () =>
        readDb.rows((db) =>
          db
            .selectFrom('inventory_transactions')
            .select('tenant_id')
            .where('tenant_id', '=', otherTenantId),
        ),
      );
      expect(foreignRows).toEqual([]);
    });

    it('sees one tenant in every kind of join without a written filter', async () => {
      const tenants = await runWithTenantContext(tenantId, () =>
        readDb.rows((db) =>
          db
            .selectFrom('inventory_transactions as booking')
            .fullJoin('catalog_items as part', 'part.id', 'booking.item_id')
            .select(['booking.tenant_id', 'part.tenant_id as part_tenant_id'])
            .distinct(),
        ),
      );
      expect(tenants.length).toBeGreaterThan(0);
      expect(
        tenants.flatMap((row) => [row.tenant_id, row.part_tenant_id]),
      ).not.toContain(otherTenantId);
    });

    it('fails without a tenant context', async () => {
      await expect(load(site, '2026-01-01', '2026-01-02')).rejects.toThrow(
        'Tenant context not initialised',
      );
    });

    it('returns exact decimals, big integers and UTC dates', async () => {
      const [row] = await runWithTenantContext(tenantId, () =>
        readDb.rows((db) =>
          db
            .selectFrom('inventory_transactions')
            .select(['quantity', 'seq', 'createdAt'])
            .where('site_id', '=', site.siteId)
            .where('createdAt', '=', new Date('2025-01-01T08:00:00.000Z')),
        ),
      );
      expect(Prisma.Decimal.isDecimal(row.quantity)).toBe(true);
      expect(typeof row.seq).toBe('bigint');
      expect(row.createdAt.toISOString()).toBe('2025-01-01T08:00:00.000Z');
    });

    it('sees rows of the open transaction, as an approved weekly report needs', async () => {
      const rollback = new Error('rollback');
      const day = '2026-01-01';
      let inside: unknown;
      await expect(
        runWithTenantContext(tenantId, () =>
          prisma.$transaction(async (tx) => {
            await site.book([receipt('part', 1, day)], tx);
            inside = await DryRunStorage.run({ isDryRun: false, tx }, () =>
              load(site, day, day),
            );
            throw rollback;
          }),
        ),
      ).rejects.toBe(rollback);
      expect(inside).toMatchObject({ average_stock_value: '30.00' });
      expect(await report(site, day, day)).toMatchObject({
        average_stock_value: '20.00',
      });
    });

    it('gives the connection back after failed queries', async () => {
      const log = jest
        .spyOn(console, 'log')
        .mockImplementation(() => undefined);
      await runWithTenantContext(tenantId, async () => {
        const failing = () =>
          readDb.rows((db) =>
            db
              .selectFrom('inventory_transactions')
              .select((eb) =>
                eb
                  .fn('date_part', [eb.val('no-such-unit'), 'createdAt'])
                  .as('x'),
              ),
          );
        const results = await Promise.allSettled(
          Array.from({ length: 15 }, failing),
        );
        expect(results.every((result) => result.status === 'rejected')).toBe(
          true,
        );
      });
      log.mockRestore();
      expect(prisma.pool.waitingCount).toBe(0);
      expect(prisma.pool.idleCount).toBe(prisma.pool.totalCount);
    });
  });

  describe('compared with the calculation in JavaScript', () => {
    const types = [
      'PURCHASE_RECEIPT',
      'SALE_ISSUE',
      'WORKSHOP_CONSUMPTION',
      'ADJUSTMENT',
      'INITIAL_BALANCE',
    ] as const;

    /** Bookings around `from`..`to`: many at the very edge of a site day, out of order, with equal values. */
    function generate(
      seed: number,
      from: string,
      to: string,
      timeZone: string,
      unvaluedShare: number,
    ): Booking[] {
      const random = randomFrom(seed);
      const start = addIsoDays(from, -200);
      const dayCount = (Date.parse(to) - Date.parse(start)) / 86_400_000 + 3;
      const instant = (part: number) => {
        // Half of the parts rest for 90 days before the end, so that the list has slow movers.
        const day =
          part < 15
            ? addIsoDays(start, random.below(100))
            : random.chance(0.5)
              ? addIsoDays(from, random.below(12) - 1)
              : addIsoDays(start, random.below(dayCount));
        const midnight = localDateStartUtc(day, timeZone).getTime();
        const offset = random.pick([
          -1, 0, 1, 3_600_000, 7_199_999, 43_200_000,
        ]);
        return new Date(midnight + offset);
      };
      const rows: Booking[] = [];
      for (let index = 0; index < 350; index += 1) {
        const part = random.below(30);
        const base = {
          item: `P${part}`,
          bin: random.below(3),
          at: instant(part),
          cost: random.chance(unvaluedShare)
            ? null
            : random.pick(['5', '10', '10', '3.3333', '0', '1234.5678']),
        };
        const amount = random.pick([0.125, 1, 1, 2, 7.5]);
        const key = `K${seed}-${index}`;
        if (random.chance(0.25)) {
          // A move within the site, a transfer from another site or only the way out.
          const ids = random.pick<Partial<Booking>>([
            { reference_id: key },
            { movement_group_id: key },
            { reference_id: key, movement_group_id: `${key}-G` },
          ]);
          const swapped = {
            reference_id: ids.movement_group_id,
            movement_group_id: ids.reference_id,
          };
          const ways = random.pick(['both', 'both', 'in', 'out']);
          if (ways !== 'in') {
            rows.push({
              ...base,
              ...ids,
              type: 'TRANSFER_OUT',
              quantity: -amount,
            });
          }
          if (ways !== 'out') {
            rows.push({
              ...base,
              ...(random.chance(0.3) ? swapped : ids),
              bin: random.below(3),
              type: 'TRANSFER_IN',
              quantity: amount,
            });
          }
          continue;
        }
        const type = random.pick(types);
        const incoming =
          type === 'PURCHASE_RECEIPT' || type === 'INITIAL_BALANCE'
            ? !random.chance(0.1)
            : random.chance(0.2);
        const id = crypto.randomUUID();
        rows.push({
          ...base,
          id,
          type,
          quantity:
            type === 'INITIAL_BALANCE' && random.chance(0.1)
              ? 0
              : incoming
                ? amount
                : -amount,
        });
        if (random.chance(0.1)) {
          rows.push({
            ...base,
            at: instant(part),
            type,
            quantity: incoming ? -amount : amount,
            reversal_of_transaction_id: id,
          });
        }
      }
      return rows;
    }

    async function addHistory(site: TestSite, seed: number) {
      const random = randomFrom(seed);
      const scope = { tenant_id: site.tenantId, site_id: site.siteId };
      const day = () =>
        random.chance(0.3)
          ? null
          : new Date(
              `${addIsoDays('2026-01-01', random.below(300))}T00:00:00.000Z`,
            );
      for (let index = 0; index < 30; index += 3) {
        const catalog_item_id = site.itemId(`P${index}`);
        if (!catalog_item_id) continue;
        await prisma.catalogItemSiteHistory.create({
          data: {
            ...scope,
            catalog_item_id,
            last_issue_date: day(),
            last_receipt_date: day(),
            first_receipt_date: day(),
          },
        });
        if (random.chance(0.5)) continue;
        await prisma.catalogItemMonthlyHistory.create({
          data: {
            ...scope,
            catalog_item_id,
            month: new Date('2025-01-01'),
            quantity: 1,
          },
        });
      }
    }

    it.each([
      [1, 'Europe/Vienna', '2026-10-20', '2026-10-31', 0],
      [2, 'Europe/Vienna', '2026-03-25', '2026-04-02', 0.01],
      [3, 'America/New_York', '2026-10-28', '2026-11-05', 0],
      [4, 'Pacific/Auckland', '2026-04-01', '2026-04-08', 0],
      // The clock changes at midnight here, so one day starts at 01:00.
      [5, 'America/Santiago', '2026-09-01', '2026-09-10', 0],
      [6, 'Asia/Kolkata', '2026-06-15', '2026-06-15', 0],
      [7, 'UTC', '2026-01-01', '2026-12-31', 0.1],
    ])(
      'gives the same answer (seed %i, %s, %s to %s, unvalued share %d)',
      async (seed, timeZone, from, to, unvaluedShare) => {
        const site = await createSite(tenantId, timeZone);
        await runWithTenantContext(tenantId, async () => {
          await site.book(generate(seed, from, to, timeZone, unvaluedShare));
          await addHistory(site, seed);
        });
        const expected = await oracle(site, from, to);
        expect(await report(site, from, to)).toEqual(expected);
        // The data must reach the interesting cases.
        expect(expected.slow_movers.length).toBeGreaterThan(0);
        expect(expected.issued_cost).not.toBe('0.00');
        if (unvaluedShare === 0) {
          expect(expected.average_stock_value).not.toBeNull();
        }
      },
    );
  });
});
