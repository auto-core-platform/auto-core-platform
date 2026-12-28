import type { PickerlContactOutcome } from '@prisma/client';
import { INestApplication } from '@nestjs/common';
import { createE2eApp } from './helpers/e2e-suite.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { indexEffectiveHides } from '../src/vehicle/pickerl/pickerl-hidden.js';
import { attachPickerlDue } from '../src/vehicle/pickerl/attach-pickerl-due.js';
import { computePickerlDue } from '../src/vehicle/pickerl/compute-pickerl-due.js';
import { monthIndex } from '../src/vehicle/pickerl/pickerl-due-buckets.js';
import { parseYearMonthString } from '../src/vehicle/pickerl/pickerl-date.util.js';
import { KFG42_EFFECTIVE_DATE } from '../src/vehicle/pickerl/pickerl-rule-sets.js';
import { VehiclePickerlBarrierService } from '../src/vehicle/vehicle-pickerl-barrier.service.js';
import { VehiclePickerlDueService } from '../src/vehicle/vehicle-pickerl-due.service.js';
import {
  VehiclePickerlQueryBuilder,
  type VehiclePickerlQuery,
} from '../src/vehicle/vehicle-pickerl-query.builder.js';

/**
 * AUT-1820: the due list filters, sorts, counts and pages in SQL. This spec proves the result equals the
 * Node computation (attachPickerlDue + isWithinWindow + compareRows + matchesContactedFilter) for a matrix of
 * vehicles and several fixed clocks, including the 2027 transition and the KFG 42 rule set. The clocks are
 * injected into the service, so no assertion depends on the real date.
 */
const fixtureClocks = [
  Date.UTC(2026, 11, 9, 12),
  Date.UTC(2027, 0, 1, 12),
  Date.UTC(2027, 3, 15, 12),
  // AUT-4238: the day before and the day of the KFG 42 switch.
  Date.UTC(2027, 4, 18, 12),
  Date.UTC(2027, 4, 19, 12),
  Date.UTC(2027, 7, 10, 12),
  Date.UTC(2028, 0, 31, 12),
].map((ms) => new Date(ms));

const queries: VehiclePickerlQuery[] = [
  {},
  { window: 30 },
  { window: 60 },
  { window: 90 },
  { status: 'OVERDUE' },
  { status: 'IN_GRACE' },
  { status: 'IN_GRACE', window: 30 },
  { status: 'DUE_SOON' },
  { status: 'OK' },
  { status: 'UNKNOWN' },
  { status: 'UNKNOWN', window: 90 },
  { status: 'DUE_SOON', window: 60 },
  { contacted: 'yes' },
  { contacted: 'no', window: 90 },
  { contacted: 'older_than', contactedDays: 30 },
  { contacted: 'no_answer' },
  { contacted: 'declined', window: 90 },
  { hidden: 'only' },
  { hidden: 'only', window: 90 },
  { status: 'UNKNOWN', hidden: 'only' },
];

describe('Pickerl due list: SQL equals Node computation (AUT-1820)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let service: VehiclePickerlDueService;
  let barriers: VehiclePickerlBarrierService;

  async function createVehicle(
    plate: string,
    firstRegistration: Date | null,
    records: {
      on: Date;
      year: number;
      month: number;
      source?: 'MANUAL' | 'EBV_IMPORTED';
    }[] = [],
    role: 'CUSTOMER' | 'USED' = 'CUSTOMER',
    forTenant = tenantId,
    annual = false,
  ) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: forTenant,
        make: 'VW',
        model: 'Parity',
        year: 2020,
        plate,
        inventory_role: role,
        first_registration_date: firstRegistration,
        pickerl_annual: annual,
      },
    });
    for (const record of records) {
      await prisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: forTenant,
          vehicle_id: vehicle.id,
          inspection_type: 'PICKERL_57A',
          inspected_on: record.on,
          plaketten_valid_until_year: record.year,
          plaketten_valid_until_month: record.month,
          source: record.source ?? 'MANUAL',
        },
      });
    }
    return vehicle;
  }

  async function seedExternalResult(params: {
    vehicleId: string;
    siteId: string;
    connectionId: string;
    suffix: string;
    outcome: 'POSITIVE' | 'NEGATIVE';
    inspectedAt: Date;
  }) {
    const importRow = await prisma.inspectionExchangeImport.create({
      data: {
        tenant_id: tenantId,
        site_id: params.siteId,
        vehicle_id: params.vehicleId,
        connection_id: params.connectionId,
        state: 'APPLIED',
        native_result_reference: `ref-${params.suffix}`,
        created_by_user_id: 'parity',
      },
    });
    const identity = await prisma.inspectionReportIdentity.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: params.vehicleId,
        zbd_report_id: `zbd-${params.suffix}`,
      },
    });
    await prisma.externalInspectionResult.create({
      data: {
        tenant_id: tenantId,
        site_id: params.siteId,
        vehicle_id: params.vehicleId,
        connection_id: params.connectionId,
        import_id: importRow.id,
        report_identity_id: identity.id,
        source_system: 'EBV',
        source_account_ref: 'parity-account',
        source_station_id: 'parity-station',
        source_result_id: `res-${params.suffix}`,
        source_revision: '1',
        source_schema_version: '1',
        occurrence_kind: 'INITIAL',
        vehicle_vin: 'WVWZZZ1JZXW000001',
        vehicle_first_registration_on: new Date(Date.UTC(2019, 5, 1)),
        inspected_at: params.inspectedAt,
        inspected_on: params.inspectedAt,
        inspector_source_person_id: 'parity',
        outcome: params.outcome,
        plate_valid_until_year: 2030,
        plate_valid_until_month: 1,
        finality: 'FINAL',
        acknowledgement_state: 'CONFIRMED',
        retrieved_at: params.inspectedAt,
        original_digest: 'a'.repeat(64),
        semantic_digest: 'b'.repeat(64),
        applied_by_user_id: 'parity',
      },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    service = app.get(VehiclePickerlDueService);
    barriers = app.get(VehiclePickerlBarrierService);
    tenantId = (await createTestTenant(prisma, 'aut-1820-parity')).tenantId;
    otherTenantId = (await createTestTenant(prisma, 'aut-1820-other')).tenantId;

    await runWithTenantContext(otherTenantId, () =>
      createVehicle(
        'P-OTHER',
        new Date(Date.UTC(2019, 5, 1)),
        [],
        'CUSTOMER',
        otherTenantId,
      ),
    );

    await runWithTenantContext(tenantId, async () => {
      const day = (y: number, m: number, d = 1) =>
        new Date(Date.UTC(y, m - 1, d));
      // One record per sticker month across both rule sets and the 2027 transition.
      const stickerMonths: [number, number][] = [
        [2025, 6],
        [2026, 9],
        [2026, 10],
        [2026, 11],
        [2026, 12],
        [2027, 1],
        [2027, 3],
        [2027, 5],
        [2027, 7],
        [2027, 10],
        [2027, 11],
        [2027, 12],
        [2028, 2],
        [2028, 5],
        [2029, 1],
        [2030, 6],
      ];
      for (const [year, month] of stickerMonths) {
        await createVehicle(`P-REC-${year}-${month}`, day(2019, 6), [
          { on: day(2024, 1), year, month },
        ]);
      }
      // No record: due from the first registration (3 or 4 years by rule set), incl. overdue → UNKNOWN.
      const firstRegistrations: (Date | null)[] = [
        day(2000, 1),
        day(2019, 12),
        day(2022, 6),
        day(2023, 3),
        day(2023, 12),
        day(2024, 3),
        day(2024, 11),
        day(2025, 1),
        day(2026, 6),
        null,
      ];
      for (const [index, first] of firstRegistrations.entries()) {
        await createVehicle(`P-NEW-${index}`, first);
      }
      // AUT-3664: annual vehicles, with and without records, on both sides of the 12-month OVERDUE limit.
      const createAnnual = (
        plate: string,
        first: Date | null,
        records: Parameters<typeof createVehicle>[2] = [],
      ) => createVehicle(plate, first, records, 'CUSTOMER', tenantId, true);
      const annualRegistrations = [
        day(2015, 5),
        day(2025, 12, 5),
        day(2026, 3),
        day(2026, 7),
        day(2027, 1),
        null,
      ];
      for (const [index, first] of annualRegistrations.entries()) {
        await createAnnual(`P-ANNUAL-NEW-${index}`, first);
      }
      for (const [year, month] of [
        [2026, 11],
        [2027, 3],
        [2027, 8],
        [2028, 2],
      ]) {
        await createAnnual(`P-ANNUAL-R${year}-${month}`, day(2019, 6), [
          { on: day(2024, 1), year, month },
        ]);
      }
      // Forced UNKNOWN keeps its due month when it was due within the last year.
      await createAnnual('P-ANNUAL-AMBIG', day(2019, 6), [
        { on: day(2024, 1), year: 2026, month: 12 },
        { on: day(2024, 1), year: 2027, month: 12 },
      ]);

      // Latest record wins over an older, later-expiring one.
      await createVehicle('P-LATEST', day(2019, 6), [
        { on: day(2022, 1), year: 2030, month: 1 },
        { on: day(2024, 1), year: 2026, month: 12 },
      ]);
      // Manual records of one day disagree → UNKNOWN; same expiry on one day is no conflict.
      await createVehicle('P-AMBIG', day(2019, 6), [
        { on: day(2024, 1), year: 2026, month: 12 },
        { on: day(2024, 1), year: 2027, month: 12 },
      ]);
      const sameExpiry = await createVehicle('P-SAMEDAY', day(2019, 6), [
        { on: day(2024, 1), year: 2026, month: 12 },
        { on: day(2024, 1), year: 2026, month: 12, source: 'EBV_IMPORTED' },
      ]);
      // Not a customer vehicle and a vehicle of another tenant never show.
      await createVehicle('P-STOCK', day(2019, 6), [], 'USED');

      // A record removed again: the trigger resets the persisted month.
      const removed = await createVehicle('P-REMOVED', day(2019, 6), [
        { on: day(2024, 1), year: 2025, month: 1 },
      ]);
      await prisma.vehicleInspectionRecord.deleteMany({
        where: { vehicle_id: removed.id },
      });

      // Barriers: open conflict, negative result, negative cleared by a later positive.
      const siteId = await resolveTestMainSiteId(prisma, tenantId);
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
      const connection = await prisma.inspectionSourceConnection.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: legalEntity.id,
          source_system: 'EBV',
          source_account_ref: 'parity-account',
          source_station_id: 'parity-station',
          profile_id: 'TEST_ONLY',
          profile_version: 'TEST_ONLY/1',
          profile_digest: 'c'.repeat(64),
        },
      });
      const conflictVehicle = await createVehicle('P-CONFLICT', day(2019, 6), [
        { on: day(2024, 1), year: 2027, month: 6 },
      ]);
      await prisma.inspectionExchangeImport.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: conflictVehicle.id,
          connection_id: connection.id,
          state: 'CONFLICT',
          native_result_reference: 'ref-conflict',
          created_by_user_id: 'parity',
        },
      });
      const negative = await createVehicle('P-NEGATIVE', day(2019, 6), [
        { on: day(2024, 1), year: 2027, month: 6 },
      ]);
      await seedExternalResult({
        vehicleId: negative.id,
        siteId,
        connectionId: connection.id,
        suffix: 'neg',
        outcome: 'NEGATIVE',
        inspectedAt: day(2026, 1),
      });
      const cleared = await createVehicle('P-CLEARED', day(2019, 6), [
        { on: day(2024, 1), year: 2027, month: 6 },
      ]);
      await seedExternalResult({
        vehicleId: cleared.id,
        siteId,
        connectionId: connection.id,
        suffix: 'cl-neg',
        outcome: 'NEGATIVE',
        inspectedAt: day(2026, 1),
      });
      await seedExternalResult({
        vehicleId: cleared.id,
        siteId,
        connectionId: connection.id,
        suffix: 'cl-pos',
        outcome: 'POSITIVE',
        inspectedAt: day(2026, 2),
      });

      // Contact logs: a contact for the current due month, an old one, one for a stale due month.
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'PRIVATE',
          first_name: 'Pia',
          last_name: 'Parity',
        },
      });
      const contacted = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, plate: 'P-REC-2026-12' },
      });
      const old = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, plate: 'P-REC-2027-3' },
      });
      const stale = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, plate: 'P-REC-2026-11' },
      });
      const logs: [string, string, Date, PickerlContactOutcome | null][] = [
        [contacted.id, '2026-12', day(2026, 12, 8), 'NO_ANSWER'],
        // Older than the latest contact: the list shows NO_ANSWER, not DECLINED.
        [contacted.id, '2026-12', day(2026, 12, 1), 'DECLINED'],
        [old.id, '2027-03', day(2026, 10, 1), 'DECLINED'],
        [stale.id, '2026-10', day(2026, 12, 8), 'NO_ANSWER'],
        [sameExpiry.id, '2026-12', day(2026, 11, 1), 'NO_ANSWER'],
        // Newer REACHED contact supersedes the NO_ANSWER one.
        [sameExpiry.id, '2026-12', day(2026, 11, 15), 'REACHED'],
      ];
      await createHides(customer.id);
      for (const [vehicleId, dueMonth, contactedAt, outcome] of logs) {
        // The log keeps the keeper of the time of the contact (AUT-3671).
        const { customer_id } = await prisma.vehicle.findFirstOrThrow({
          where: { id: vehicleId },
          select: { customer_id: true },
        });
        await prisma.pickerlContactLog.create({
          data: {
            tenant_id: tenantId,
            vehicle_id: vehicleId,
            customer_id,
            due_month: dueMonth,
            contacted_at: contactedAt,
            channel: 'PHONE',
            outcome,
          },
        });
      }
      // A contact with a former keeper does not count (AUT-3671).
      const changed = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, plate: 'P-REC-2027-5' },
      });
      await prisma.pickerlContactLog.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: changed.id,
          customer_id: customer.id,
          due_month: '2027-05',
          contacted_at: day(2026, 12, 8),
          channel: 'PHONE',
          outcome: 'NO_ANSWER',
        },
      });
    });
  });

  /** Hides: two that still count, one after a due month change and one after a keeper change (AUT-1810). */
  async function createHides(customerId: string) {
    const byPlate = (plate: string) =>
      prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, plate },
      });
    const noDue = await prisma.vehicle.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        inventory_role: 'CUSTOMER',
        pickerl_due_idx_legacy: null,
      },
    });
    const hides: [string, string | null, string | null][] = [
      [(await byPlate('P-REC-2026-12')).id, '2026-12', null],
      [(await byPlate('P-REC-2027-3')).id, '2027-01', null],
      [(await byPlate('P-REC-2026-11')).id, '2026-11', customerId],
      [noDue.id, null, null],
    ];
    for (const [vehicleId, dueMonth, hideCustomerId] of hides) {
      await prisma.pickerlHiddenVehicle.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          reason: 'DEREGISTERED',
          due_month: dueMonth,
          customer_id: hideCustomerId,
        },
      });
    }
  }

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantId);
    await cleanupTestTenantGraph(prisma, otherTenantId);
    await teardownTestApp(app);
  });

  const scope = () => ({
    tenantId,
    authorizedSiteIds: [] as string[],
    activeSiteId: null,
  });

  /** The Node reference: every vehicle, computed and filtered like the list did before AUT-1820. */
  async function nodeReference(query: VehiclePickerlQuery, today: Date) {
    const vehicles = await prisma.vehicle.findMany({
      where: { tenant_id: tenantId, inventory_role: 'CUSTOMER' },
      include: {
        inspection_records: {
          orderBy: [
            { inspected_on: 'desc' },
            { plaketten_valid_until_year: 'asc' },
            { plaketten_valid_until_month: 'asc' },
          ],
        },
      },
    });
    const barrierMap = await barriers.loadBarrierFlagsByVehicleIds(
      tenantId,
      vehicles.map((vehicle) => vehicle.id),
    );
    const windowEnd = VehiclePickerlQueryBuilder.resolveWindowEnd(query, today);
    const logs = await prisma.pickerlContactLog.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ contacted_at: 'desc' }, { created_at: 'desc' }],
    });
    const hides = await prisma.pickerlHiddenVehicle.findMany({
      where: { tenant_id: tenantId },
    });
    const withDue = vehicles.map((vehicle) =>
      attachPickerlDue(
        { ...vehicle, pickerl_barriers: barrierMap.get(vehicle.id) },
        today,
      ),
    );
    const effectiveHides = indexEffectiveHides(withDue, hides);
    return withDue
      .filter((vehicle) => effectiveHides.has(vehicle.id) === 'hidden' in query)
      .filter((vehicle) =>
        VehiclePickerlQueryBuilder.isWithinWindow(
          vehicle.pickerl_due,
          query,
          windowEnd,
        ),
      )
      .filter((vehicle) => {
        const latest = logs.find(
          (log) =>
            log.vehicle_id === vehicle.id &&
            log.customer_id === vehicle.customer_id &&
            (log.due_month ?? null) === (vehicle.pickerl_due.due_month ?? null),
        );
        return VehiclePickerlQueryBuilder.matchesContactedFilter(
          latest?.contacted_at ?? null,
          query,
          today,
          latest?.outcome ?? null,
        );
      })
      .sort((left, right) =>
        VehiclePickerlQueryBuilder.compareRows(left, right),
      );
  }

  const sortKey = (row: {
    pickerl_due: { status: string; due_month?: string | null };
  }) => `${row.pickerl_due.status}|${row.pickerl_due.due_month ?? '-'}`;

  const cases = fixtureClocks.flatMap((today) =>
    queries.map((query) => [today, query] as const),
  );

  it.each(cases)(
    'matches the Node computation for clock %s and query %j',
    async (today, query) => {
      const expected = await runWithTenantContext(tenantId, () =>
        nodeReference(query, today),
      );
      const pageSize = 7;
      const pages: Awaited<ReturnType<typeof service.listDuePage>>[] = [];
      await runWithTenantContext(tenantId, async () => {
        for (let offset = 0; offset <= expected.length; offset += pageSize) {
          pages.push(
            await service.listDuePage(query, scope(), today, {
              offset,
              limit: pageSize,
            }),
          );
        }
      });
      const rows = pages.flatMap((page) => page.rows);

      expect(pages.every((page) => page.total === expected.length)).toBe(true);
      expect(rows.map(sortKey)).toEqual(expected.map(sortKey));
      expect(rows.map((row) => row.id).sort()).toEqual(
        expected.map((row) => row.id).sort(),
      );
      expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    },
  );

  it('keeps the pages stable and the total for an offset past the end', async () => {
    const today = fixtureClocks[0];
    const empty = await runWithTenantContext(tenantId, () =>
      service.listDuePage({}, scope(), today, { offset: 500, limit: 25 }),
    );
    const all = await runWithTenantContext(tenantId, () =>
      service.listDuePage({}, scope(), today, { offset: 0, limit: 500 }),
    );

    expect(empty.rows).toEqual([]);
    expect(empty.total).toBe(all.total);
    expect(all.total).toBeGreaterThan(30);
  });

  it('never lists stock vehicles or another tenant', async () => {
    const all = await runWithTenantContext(tenantId, () =>
      service.listDuePage({}, scope(), fixtureClocks[0], {
        offset: 0,
        limit: 500,
      }),
    );
    const plates = all.rows.map((row) => row.plate);

    expect(plates).not.toContain('P-STOCK');
    expect(plates).not.toContain('P-OTHER');
  });

  it('searches over every candidate and pages the hits in the database', async () => {
    const hit = await runWithTenantContext(tenantId, () =>
      service.listDuePage({ search: 'rec-2027-3' }, scope(), fixtureClocks[0], {
        offset: 0,
        limit: 25,
      }),
    );

    expect(hit.rows.map((row) => row.plate)).toEqual(['P-REC-2027-3']);
    expect(hit.total).toBe(1);
  });

  it.each(fixtureClocks)(
    'stores the computed due month of every vehicle on %s, per tenant (AUT-4238)',
    async (onDate) => {
      for (const tenant of [tenantId, otherTenantId]) {
        const vehicles = await runWithTenantContext(tenant, () =>
          prisma.vehicle.findMany({
            where: { tenant_id: tenant },
            include: { inspection_records: true },
          }),
        );
        const mismatches = vehicles.flatMap((vehicle) => {
          const dueMonth = computePickerlDue(
            vehicle,
            vehicle.inspection_records,
            onDate,
          ).due_month;
          // UNKNOWN has no due month; manual ambiguity picks between records of one day.
          if (!dueMonth || vehicle.pickerl_forced_unknown) return [];
          const stored =
            onDate >= new Date(KFG42_EFFECTIVE_DATE)
              ? vehicle.pickerl_due_idx_kfg42
              : vehicle.pickerl_due_idx_legacy;
          return stored === monthIndex(parseYearMonthString(dueMonth))
            ? []
            : [{ plate: vehicle.plate, stored, dueMonth }];
        });

        expect(vehicles.length).toBeGreaterThan(0);
        expect(mismatches).toEqual([]);
      }
    },
  );

  it('keeps the persisted month in step with record changes (trigger)', async () => {
    const [vehicle, ambiguous, latest] = await runWithTenantContext(
      tenantId,
      () =>
        Promise.all(
          ['P-REMOVED', 'P-AMBIG', 'P-LATEST'].map((plate) =>
            prisma.vehicle.findFirstOrThrow({
              where: { tenant_id: tenantId, plate },
            }),
          ),
        ),
    );

    expect(vehicle.pickerl_record_month_idx).toBeNull();
    expect(vehicle.pickerl_forced_unknown).toBe(false);
    expect(ambiguous.pickerl_forced_unknown).toBe(true);
    expect(latest.pickerl_record_month_idx).toBe(2026 * 12 + 12 - 1);
  });

  it('moves the registration-based due month with the first registration (trigger)', async () => {
    const created = await runWithTenantContext(tenantId, async () => {
      const vehicle = await createVehicle(
        'P-EZ-MOVE',
        new Date(Date.UTC(2022, 5, 10)),
      );
      const before = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, id: vehicle.id },
      });
      await prisma.vehicle.update({
        where: { id: vehicle.id },
        data: { first_registration_date: new Date(Date.UTC(2023, 2, 5)) },
      });
      const after = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, id: vehicle.id },
      });
      return { before, after };
    });

    expect(created.before.pickerl_due_idx_legacy).toBe(2022 * 12 + 5 + 36);
    expect(created.before.pickerl_due_idx_kfg42).toBe(2022 * 12 + 5 + 48);
    expect(created.after.pickerl_due_idx_legacy).toBe(2023 * 12 + 2 + 36);
    expect(created.after.pickerl_record_month_idx).toBeNull();
  });

  it('persists a one-year due month for annual vehicles and follows the flag (AUT-3664 trigger)', async () => {
    const months = await runWithTenantContext(tenantId, async () => {
      const vehicle = await createVehicle(
        'P-ANNUAL-TOGGLE',
        new Date(Date.UTC(2025, 11, 5)),
      );
      const read = () =>
        prisma.vehicle.findFirstOrThrow({
          where: { tenant_id: tenantId, id: vehicle.id },
        });
      const setAnnual = (pickerl_annual: boolean) =>
        prisma.vehicle.update({
          where: { id: vehicle.id },
          data: { pickerl_annual },
        });
      await setAnnual(true);
      const on = await read();
      await setAnnual(false);
      const off = await read();
      await prisma.vehicle.delete({ where: { id: vehicle.id } });
      return { on, off };
    });

    const december2025 = 2025 * 12 + 11;
    expect(months.on.pickerl_due_idx_legacy).toBe(december2025 + 12);
    expect(months.on.pickerl_due_idx_kfg42).toBe(december2025 + 12);
    expect(months.off.pickerl_due_idx_legacy).toBe(december2025 + 36);
    expect(months.off.pickerl_due_idx_kfg42).toBe(december2025 + 48);
  });

  it('flags the vehicle while an exchange conflict is open and clears it when resolved (trigger)', async () => {
    const flags = await runWithTenantContext(tenantId, async () => {
      const [conflict] = await Promise.all([
        prisma.vehicle.findFirstOrThrow({
          where: { tenant_id: tenantId, plate: 'P-CONFLICT' },
        }),
      ]);
      const exchange = await prisma.inspectionExchangeImport.findFirstOrThrow({
        where: { tenant_id: tenantId, vehicle_id: conflict.id },
      });
      await prisma.inspectionExchangeImport.update({
        where: { id: exchange.id },
        data: { state: 'APPLIED' },
      });
      const cleared = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, id: conflict.id },
      });
      await prisma.inspectionExchangeImport.update({
        where: { id: exchange.id },
        data: { state: 'CONFLICT' },
      });
      const again = await prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, id: conflict.id },
      });
      return { was: conflict, cleared, again };
    });

    expect(flags.was.pickerl_forced_unknown).toBe(true);
    expect(flags.cleared.pickerl_forced_unknown).toBe(false);
    expect(flags.again.pickerl_forced_unknown).toBe(true);
  });

  it('keeps the stored due state right when two transactions write records of one vehicle (lock)', async () => {
    const stored = await runWithTenantContext(tenantId, async () => {
      const vehicle = await createVehicle(
        'P-CONCURRENT',
        new Date(Date.UTC(2019, 5, 1)),
      );
      const record = (on: Date, year: number) => ({
        tenant_id: tenantId,
        vehicle_id: vehicle.id,
        inspection_type: 'PICKERL_57A' as const,
        inspected_on: on,
        plaketten_valid_until_year: year,
        plaketten_valid_until_month: 1,
      });
      let releaseFirst: () => void = () => undefined;
      const firstWritten = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let firstDone: () => void = () => undefined;
      const firstCommitGate = new Promise<void>((resolve) => {
        firstDone = resolve;
      });

      // T1 writes the newer record and stays open; T2 writes an older one meanwhile.
      const first = prisma.$transaction(async (tx) => {
        await tx.vehicleInspectionRecord.create({
          data: record(new Date(Date.UTC(2024, 5, 1)), 2027),
        });
        releaseFirst();
        await firstCommitGate;
      });
      await firstWritten;
      const second = prisma.$transaction(async (tx) => {
        await tx.vehicleInspectionRecord.create({
          data: record(new Date(Date.UTC(2022, 5, 1)), 2030),
        });
      });
      // T2 waits on the vehicle row lock of T1; commit T1 so T2 recomputes with T1's row visible.
      await new Promise((resolve) => setTimeout(resolve, 300));
      firstDone();
      await Promise.all([first, second]);

      return prisma.vehicle.findFirstOrThrow({
        where: { tenant_id: tenantId, id: vehicle.id },
      });
    });

    expect(stored.pickerl_record_month_idx).toBe(2027 * 12);
    expect(stored.pickerl_due_idx_legacy).toBe(2027 * 12);
  });
});
