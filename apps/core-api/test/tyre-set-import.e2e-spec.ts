import { serializeCsv } from '../src/import/csv-parse.util.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'customer_external_id',
  'vehicle_external_id',
  'site_code',
  'bin_code',
  'bin_label',
  'label',
  'season',
  'tyre_count',
  'rim_type',
  'brand',
  'model',
  'dimension',
  'positions_json',
  'condition_notes',
  'status',
  'stored_since',
  'last_change_on',
  'planned_swap_on',
];

const CUSTOMER_HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
];
const VEHICLE_HEADERS = ['external_id', 'vin', 'make', 'model', 'year'];

function isoDaysAgo(baseIso: string, days: number): string {
  const date = new Date(`${baseIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function isoDaysAhead(baseIso: string, days: number): string {
  const date = new Date(`${baseIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

describe('Tyre set import (e2e)', () => {
  const suite = setupImportE2eSuite('aut636-tyre');
  const {
    dryRun,
    applyJob,
    applyWithTotals,
    rowsOf,
    mappings,
    expectHidden,
    expectForbidden,
    expectUnapplied,
  } = createImportTestClient(suite, {
    entityType: 'TYRE_SET',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['TyreSet'],
  });

  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: CUSTOMER_HEADERS,
    auditEntityTypes: ['Customer'],
  });

  const vehicles = createImportTestClient(suite, {
    entityType: 'VEHICLE',
    sourceSystem: SOURCE,
    headers: VEHICLE_HEADERS,
    auditEntityTypes: ['Vehicle'],
  });

  let today: string;
  let storedSince: string;
  let plannedSwapOn: string;
  let siteCode: string;
  let locationId: string;

  function tyreRow(overrides: Record<string, string> = {}): Record<string, string> {
    return {
      external_id: 'TYRE-001',
      customer_external_id: 'CUST-001',
      vehicle_external_id: 'VEH-001',
      site_code: siteCode,
      bin_code: 'TYRES-A1',
      bin_label: 'A1',
      label: 'Synthetic winter set',
      season: 'WINTER',
      tyre_count: '4',
      rim_type: 'ALLOY',
      brand: 'Synthetic Tyres',
      model: 'Snow Example',
      dimension: '205/55 R16',
      positions_json: JSON.stringify({
        FL: { brand: 'Synthetic Tyres', model: 'Snow Example', dimension: '205/55 R16', dot_code: '1024', tread_depth_mm: '6.50' },
        FR: { brand: 'Synthetic Tyres', model: 'Snow Example', dimension: '205/55 R16', dot_code: '1024', tread_depth_mm: '6.40' },
        RL: { brand: 'Synthetic Tyres', model: 'Snow Example', dimension: '205/55 R16', dot_code: '1124', tread_depth_mm: '6.20' },
        RR: { brand: 'Synthetic Tyres', model: 'Snow Example', dimension: '205/55 R16', dot_code: '1124', tread_depth_mm: '6.10' },
      }),
      condition_notes: 'TPMS sensors OK',
      status: 'IN_STORAGE',
      stored_since: storedSince,
      last_change_on: storedSince,
      planned_swap_on: plannedSwapOn,
      ...overrides,
    };
  }

  beforeEach(async () => {
    today = viennaIsoDay(new Date());
    storedSince = isoDaysAgo(today, 30);
    plannedSwapOn = isoDaysAhead(today, 5);

    for (const t of [suite.tenant, suite.otherTenant]) {
      await createTenantAwarePrisma(suite.basePrisma, t.tenantId).importSource.create({
        data: { tenant_id: t.tenantId, key: SOURCE, label: 'Synthetic Import' },
      });
    }

    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, code: 'MAIN' },
    });
    siteCode = site.code;

    const location = await suite.prisma.storageLocation.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        site_id: site.id,
        code: 'TYRES-A1',
        name: 'Tyre Rack A1',
        type: 'customer_storage',
      },
    });
    locationId = location.id;

    const custCsv = Buffer.from(
      serializeCsv(CUSTOMER_HEADERS, [['CUST-001', 'PRIVATE', 'Max', 'Muster']], ';'),
      'utf8',
    );
    const custJob = await customers.dryRun(custCsv, {});
    await customers.applyJob(custJob.id);

    const vehCsv = Buffer.from(
      serializeCsv(VEHICLE_HEADERS, [['VEH-001', 'ZZZ00000000000636', 'Synthetic', 'Model One', '2020']], ';'),
      'utf8',
    );
    const vehJob = await vehicles.dryRun(vehCsv, {});
    await vehicles.applyJob(vehJob.id);
  });

  it('imports IN_STORAGE sets with migrated event, idempotent replay, bin_label fallback, and swap-due visibility', async () => {
    const job = await dryRun([
      tyreRow(),
      tyreRow({
        external_id: 'TYRE-002',
        bin_code: '',
        bin_label: 'Shelf B-99',
        condition_notes: 'Mixed season on rear axle',
      }),
    ]);

    expect(job.totals).toMatchObject({ create: 2, update: 0, skip: 0, error: 0 });
    await applyWithTotals(job, { create: 2, update: 0, skip: 0, error: 0 });

    const sets = await suite.prisma.tyreSet.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      include: { events: true },
      orderBy: { label: 'asc' },
    });
    expect(sets).toHaveLength(2);
    const linked = sets.find((set) => set.location_id === locationId);
    const unmatched = sets.find((set) => set.bin_label === 'Shelf B-99');
    expect(linked).toMatchObject({
      location_id: locationId,
      bin_label: 'A1',
      status: 'IN_STORAGE',
      tread_depth_mm_json: { FL: 6.5, FR: 6.4, RL: 6.2, RR: 6.1 },
      stored_since: new Date(`${storedSince}T00:00:00.000Z`),
      planned_swap_on: new Date(`${plannedSwapOn}T00:00:00.000Z`),
    });
    expect(unmatched).toMatchObject({
      location_id: null,
      bin_label: 'Shelf B-99',
      status: 'IN_STORAGE',
    });
    expect(linked?.last_change_on).toEqual(
      new Date(`${storedSince}T00:00:00.000Z`),
    );
    expect(linked?.events).toHaveLength(1);
    expect(linked?.events[0]).toMatchObject({
      event_type: 'IMPORT_BASELINE',
      to_location_id: locationId,
      note: 'migrated:IN_STORAGE',
    });
    expect(linked?.events[0].occurred_at).not.toEqual(
      new Date(`${storedSince}T00:00:00.000Z`),
    );

    // Idempotent replay
    const replay = await dryRun([tyreRow()]);
    expect(replay.totals).toMatchObject({ create: 0, update: 0, skip: 1, error: 0 });
    await applyWithTotals(replay, { create: 0, update: 0, skip: 1, error: 0 });
    expect(await mappings()).toHaveLength(2);
  });

  it('respects include_returned_history option and 12-month cutoff', async () => {
    const recentReturn = isoDaysAgo(today, 60);
    const oldReturn = isoDaysAgo(today, 400);

    const rows = [
      tyreRow({
        external_id: 'TYRE-RET-RECENT',
        status: 'RETURNED',
        bin_code: '',
        bin_label: '',
        stored_since: isoDaysAgo(today, 120),
        last_change_on: recentReturn,
      }),
      tyreRow({
        external_id: 'TYRE-RET-OLD',
        status: 'RETURNED',
        bin_code: '',
        bin_label: '',
        stored_since: isoDaysAgo(today, 500),
        last_change_on: oldReturn,
      }),
    ];

    const offJob = await dryRun(rows, { include_returned_history: false });
    expect(offJob.totals).toMatchObject({ create: 0, skip: 2, error: 0 });

    const onJob = await dryRun(rows, { include_returned_history: true });
    expect(onJob.totals).toMatchObject({ create: 1, skip: 1, error: 0 });
    await applyWithTotals(onJob, { create: 1, skip: 1, error: 0 });
  });

  it('rejects missing customer as error and enforces tenant isolation', async () => {
    const invalidJob = await dryRun([
      tyreRow({ external_id: 'TYRE-NO-CUST', customer_external_id: '' }),
    ]);
    expect(invalidJob.totals).toMatchObject({ create: 0, error: 1 });
    const [row] = await rowsOf(invalidJob.id);
    expect(row.action).toBe('ERROR');

    const job = await dryRun([tyreRow()]);
    await expectHidden(job.id, suite.otherToken);
    await expectUnapplied(job.id);

    const otherJob = await dryRun([tyreRow()], {}, suite.otherToken);
    expect(otherJob.totals).toMatchObject({ create: 0, error: 1 });
  });

  it.each(['SALES', 'TECH'] as const)(
    'denies %s upload and apply within the owning tenant',
    async (role) => {
      const job = await dryRun([tyreRow()]);
      await expectForbidden(job.id, [tyreRow()], role);
      await expectUnapplied(job.id);
    },
  );
});
