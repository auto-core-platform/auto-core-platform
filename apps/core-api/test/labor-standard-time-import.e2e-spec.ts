import { readFileSync } from 'node:fs';
import request from 'supertest';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'make',
  'code',
  'model',
  'year_from',
  'year_to',
  'engine_code',
  'standard_aw',
];

function timeRow(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'ST-001',
    make: 'Example Make',
    code: '001',
    model: 'Model A',
    year_from: '2010',
    year_to: '2015',
    engine_code: '',
    standard_aw: '1,50',
    ...overrides,
  };
}

describe('Labor standard time import (e2e)', () => {
  const suite = setupImportE2eSuite('aut1176-standard-times');
  const times = createImportTestClient(suite, {
    entityType: 'LABOR_STANDARD_TIME',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['LaborFitment'],
  });

  async function createOperation(
    tenantId: string,
    code = 'EX-001',
    makeBrandId?: number,
  ) {
    return createTenantAwarePrisma(
      suite.basePrisma,
      tenantId,
    ).laborOperation.create({
      data: {
        tenant_id: tenantId,
        code,
        description: 'Synthetic operation',
        standard_aw: 1,
        hourly_rate: 100,
        make_brand_id: makeBrandId,
      },
    });
  }

  function tenantFitments(tenantId = suite.tenant.tenantId) {
    return createTenantAwarePrisma(
      suite.basePrisma,
      tenantId,
    ).laborFitment.findMany({
      where: { tenant_id: tenantId },
      orderBy: [{ model: 'asc' }, { year_from: 'asc' }],
    });
  }

  beforeEach(async () => {
    for (const t of [suite.tenant, suite.otherTenant]) {
      await createTenantAwarePrisma(
        suite.basePrisma,
        t.tenantId,
      ).importSource.create({
        data: { tenant_id: t.tenantId, key: SOURCE, label: 'Synthetic Import' },
      });
    }
  });

  it('creates a fitment with standard_aw for a known operation', async () => {
    const operation = await createOperation(suite.tenant.tenantId);
    const job = await times.dryRun([
      timeRow(),
      timeRow({ external_id: 'ST-002', model: 'Model B', year_from: '' }),
    ]);
    expect(job.totals).toMatchObject({ rows: 2, create: 2, error: 0 });
    await times.applyJob(job.id);

    const stored = await tenantFitments();
    expect(
      stored.map((f) => [
        f.labor_operation_id,
        f.model,
        f.year_from,
        f.year_to,
        Number(f.standard_aw),
      ]),
    ).toEqual([
      [operation.id, 'Model A', 2010, 2015, 1.5],
      [operation.id, 'Model B', null, 2015, 1.5],
    ]);
    expect(await times.mappings()).toHaveLength(2);
  });

  it('changes nothing when the same file is imported twice', async () => {
    await createOperation(suite.tenant.tenantId);
    const rows = [timeRow()];
    await times.applyJob((await times.dryRun(rows)).id);
    const before = await tenantFitments();
    const mappingsBefore = await times.mappings();

    const replay = await times.dryRun(rows, { update_existing: true });
    expect(replay.totals).toMatchObject({ create: 0, update: 0, skip: 1 });
    await times.applyJob(replay.id);

    expect(await tenantFitments()).toEqual(before);
    expect(await times.mappings()).toEqual(mappingsBefore);
  });

  it('reports row errors for unknown operation, bad years, bad time and repeated key', async () => {
    await createOperation(suite.tenant.tenantId);
    const job = await times.dryRun([
      timeRow({ external_id: 'E-1', code: '999' }),
      timeRow({ external_id: 'E-2', year_from: '2020', year_to: '2015' }),
      timeRow({ external_id: 'E-3', standard_aw: '0' }),
      timeRow({ external_id: 'E-4' }),
      timeRow({ external_id: 'E-5' }),
    ]);
    expect(job.totals).toMatchObject({ create: 1, error: 4 });
    const rows = await times.rowsOf(job.id);
    expect(rows[0].errors[0].code).toBe('LABOR_OPERATION_UNKNOWN');
    expect(rows[4].errors[0].code).toBe('IMPORT_NATURAL_KEY_CONFLICT');
  });

  it('rejects a row whose operation belongs to another make with the same prefix', async () => {
    const brand = await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).brand.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Example Motor',
        normalized_name: 'EXAMPLEMOTOR',
        isVehicleMake: true,
        isPartManufacturer: false,
      },
    });
    await createOperation(suite.tenant.tenantId, 'EX-001', brand.id);
    const job = await times.dryRun([timeRow({ make: 'Example Make' })]);
    expect(job.totals).toMatchObject({ create: 0, error: 1 });
    expect((await times.rowsOf(job.id))[0].errors[0].code).toBe(
      'IMPORT_LABOR_CODE_OTHER_MAKE',
    );
  });

  it('keeps fitments created by other means when the key differs', async () => {
    const operation = await createOperation(suite.tenant.tenantId);
    const legacy = await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).laborFitment.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        labor_operation_id: operation.id,
        make: 'Example Make',
        model: 'Model Z',
        standard_aw: 9,
      },
    });
    const job = await times.dryRun([timeRow()], { update_existing: true });
    await times.applyJob(job.id);

    const stored = await tenantFitments();
    expect(stored).toHaveLength(2);
    expect(stored.find((f) => f.id === legacy.id)).toMatchObject({
      model: 'Model Z',
      year_from: null,
    });
    expect(Number(stored.find((f) => f.id === legacy.id)?.standard_aw)).toBe(9);
  });

  it('never matches operations or fitments of another tenant', async () => {
    const foreign = await createOperation(suite.otherTenant.tenantId);
    const job = await times.dryRun([timeRow()], { update_existing: true });
    expect(job.totals).toMatchObject({ create: 0, error: 1 });
    expect((await times.rowsOf(job.id))[0].errors[0].code).toBe(
      'LABOR_OPERATION_UNKNOWN',
    );
    await times.applyJob(job.id);
    expect(await tenantFitments()).toHaveLength(0);
    expect(await tenantFitments(suite.otherTenant.tenantId)).toHaveLength(0);
    expect(foreign.tenant_id).toBe(suite.otherTenant.tenantId);
  });

  it('rejects overlapping years against stored times and within the file (AUT-4329)', async () => {
    await createOperation(suite.tenant.tenantId);
    await times.applyJob((await times.dryRun([timeRow()])).id);

    const job = await times.dryRun([
      timeRow({ external_id: 'O-1', year_from: '2015', year_to: '2018' }),
      timeRow({ external_id: 'O-2', year_from: '2016', year_to: '2019' }),
      timeRow({ external_id: 'O-3', year_from: '2019', year_to: '' }),
      timeRow({ external_id: 'O-4', year_from: '2011', engine_code: 'CJSA' }),
    ]);

    expect(job.totals).toMatchObject({ create: 1, error: 3 });
    const rows = await times.rowsOf(job.id);
    expect(rows.map((row) => row.errors[0]?.code ?? null)).toEqual([
      'IMPORT_LABOR_FITMENT_OVERLAP',
      null,
      'IMPORT_LABOR_FITMENT_OVERLAP',
      'IMPORT_LABOR_FITMENT_OVERLAP',
    ]);
  });

  it('refuses at apply what another job made overlapping after the dry run (AUT-4329)', async () => {
    await createOperation(suite.tenant.tenantId);
    const first = await times.dryRun([timeRow({ external_id: 'J-1' })]);
    const second = await times.dryRun([
      timeRow({ external_id: 'J-2', year_from: '2014', year_to: '2018' }),
    ]);

    await times.applyJob(first.id);
    await request(suite.app.getHttpServer())
      .post(`/api/imports/${second.id}/apply`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(202);

    expect(await tenantFitments()).toHaveLength(1);
    const [row] = await times.rowsOf(second.id);
    expect(row.errors[0].code).toBe('IMPORT_LABOR_FITMENT_OVERLAP');
  });

  it('rejects filling timeless fitments into overlapping times (AUT-4329)', async () => {
    const operation = await createOperation(suite.tenant.tenantId);
    const prisma = createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    for (const [year_from, year_to] of [
      [2010, 2015],
      [2014, 2018],
    ]) {
      await prisma.laborFitment.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          labor_operation_id: operation.id,
          make: 'Example Make',
          model: 'Model A',
          year_from,
          year_to,
        },
      });
    }

    const job = await times.dryRun(
      [
        timeRow({ external_id: 'F-1' }),
        timeRow({ external_id: 'F-2', year_from: '2014', year_to: '2018' }),
      ],
      { update_existing: true },
    );

    expect(job.totals).toMatchObject({ update: 1, error: 1 });
    expect((await times.rowsOf(job.id))[1].errors[0].code).toBe(
      'IMPORT_LABOR_FITMENT_OVERLAP',
    );
  });

  it('lists stored overlaps in the report query without changing them (AUT-4329)', async () => {
    const operation = await createOperation(suite.tenant.tenantId);
    const prisma = createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    for (const [year_from, year_to, standard_aw] of [
      [2010, 2015, 1],
      [2014, 2018, 2],
      [2019, null, 3],
    ] as const) {
      await prisma.laborFitment.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          labor_operation_id: operation.id,
          make: 'Example Make',
          model: 'Model A',
          year_from,
          year_to,
          standard_aw,
        },
      });
    }
    const before = await tenantFitments();
    const query = readFileSync(
      new URL(
        '../../../docs/internal/02-Feature-Specs/Labor/labor-time-overlaps.sql',
        import.meta.url,
      ),
      'utf8',
    );

    const report =
      await suite.basePrisma.$queryRawUnsafe<
        Array<{ tenant_id: string; year_from_a: number; year_from_b: number }>
      >(query);

    const own = report.filter((r) => r.tenant_id === suite.tenant.tenantId);
    expect(own).toHaveLength(1);
    expect([own[0].year_from_a, own[0].year_from_b].sort()).toEqual([
      2010, 2014,
    ]);
    expect(await tenantFitments()).toEqual(before);
  });
});
