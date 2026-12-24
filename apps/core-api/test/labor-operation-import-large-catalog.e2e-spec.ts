import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

/** PostgreSQL allows 65,535 bound parameters per statement. */
const CATALOG_SIZE = 100_000;
const FILE_ROWS = 2_000;
const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'make',
  'code',
  'description',
  'standard_aw',
  'hourly_rate',
  'fitment_make',
  'fitment_model',
];

type Range = [from: number, to: number];

function rowsFor(
  [from, to]: Range,
  row: (n: number) => Record<string, string>,
): Record<string, string>[] {
  return Array.from({ length: to - from + 1 }, (_, i) => ({
    // Hours in the file: 0.1 h is the 1 AW of the seeded operations.
    standard_aw: '0,1',
    hourly_rate: '80',
    ...row(from + i),
  }));
}

/** 2,000 rows that reach existing operations by code, external id and make. */
function fileRows(): Record<string, string>[] {
  return [
    // Same data: matched by code, nothing to change.
    ...rowsFor([1, 500], (n) => ({
      external_id: `FILE-${n}`,
      code: `CAT-${n}`,
      description: `Operation ${n}`,
      fitment_make: 'Synthetic',
      fitment_model: 'Model One',
    })),
    // Changed description under a lower-case code: matched ignoring case.
    ...rowsFor([501, 1000], (n) => ({
      external_id: `FILE-${n}`,
      code: `cat-${n}`,
      description: `Changed ${n}`,
    })),
    // Known external id with a code that no operation has yet.
    ...rowsFor([99_001, 99_500], (n) => ({
      external_id: `MAPPED-${n}`,
      code: `RECODED-${n}`,
      description: `Operation ${n}`,
    })),
    // Make-scoped codes of the existing operations EX-M1..EX-M100.
    ...rowsFor([1, 100], (n) => ({
      external_id: `MAKE-${n}`,
      make: 'Example Make',
      code: `M${n}`,
      description: `Make operation ${n}`,
    })),
    ...rowsFor([1, 400], (n) => ({
      external_id: `NEW-${n}`,
      code: `NEW-${n}`,
      description: `New operation ${n}`,
    })),
  ];
}

describe('Labor operation import with a large catalog (e2e)', () => {
  const suite = setupImportE2eSuite('aut4314-labor');
  const { dryRun, applyJob, applyWithTotals, rowsOf } = createImportTestClient(
    suite,
    {
      entityType: 'LABOR_OPERATION',
      sourceSystem: SOURCE,
      headers: HEADERS,
      auditEntityTypes: ['LaborOperation'],
    },
  );

  async function seedCatalog(
    tenantId: string,
    importJobId: string,
  ): Promise<void> {
    const prisma = createTenantAwarePrisma(suite.basePrisma, tenantId);
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: 'Example Make',
        normalized_name: 'EXAMPLEMAKE',
        isVehicleMake: true,
        isPartManufacturer: false,
      },
    });
    await suite.basePrisma.$executeRaw`
      INSERT INTO labor_operations
        (id, tenant_id, code, description, standard_aw, hourly_rate, "updatedAt")
      SELECT gen_random_uuid(), ${tenantId}, 'CAT-' || n, 'Operation ' || n, 1, 80, now()
      FROM generate_series(1, ${CATALOG_SIZE}::int) AS n`;
    await suite.basePrisma.$executeRaw`
      INSERT INTO labor_operations
        (id, tenant_id, code, description, standard_aw, hourly_rate, make_brand_id, "updatedAt")
      SELECT gen_random_uuid(), ${tenantId}, 'EX-M' || n, 'Make operation ' || n, 1, 80, ${brand.id}::int, now()
      FROM generate_series(1, 100) AS n`;
    // Fresh statistics: foreign key checks and cleanup must not scan the tenant per row.
    await suite.basePrisma.$executeRaw`ANALYZE labor_operations`;
    await suite.basePrisma.$executeRaw`
      INSERT INTO labor_fitments
        (id, tenant_id, labor_operation_id, make, model, "updatedAt")
      SELECT gen_random_uuid(), tenant_id, id, 'Synthetic', 'Model One', now()
      FROM labor_operations
      WHERE tenant_id = ${tenantId}
        AND code IN (SELECT 'CAT-' || n FROM generate_series(1, 500) AS n)`;
    await suite.basePrisma.$executeRaw`
      INSERT INTO external_id_mappings
        (id, tenant_id, entity_type, source_system, external_id, entity_id, first_seen_import_job_id)
      SELECT gen_random_uuid(), tenant_id, 'LABOR_OPERATION', ${SOURCE},
        'MAPPED-' || substr(code, 5), id, ${importJobId}
      FROM labor_operations
      WHERE tenant_id = ${tenantId} AND code LIKE 'CAT-99%'`;
  }

  it('dry-runs and applies a 2,000 row file against 100,000 existing operations', async () => {
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic Import',
      },
    });
    // Mappings reference an import job; an all-error dry run creates one.
    const seedJob = await dryRun([{ external_id: 'SEED' }]);
    await seedCatalog(suite.tenant.tenantId, seedJob.id);
    // The other tenant owns one of the file's new codes; it must not match.
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.otherTenant.tenantId,
    ).laborOperation.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        code: 'NEW-1',
        description: 'Other tenant',
        standard_aw: 1,
        hourly_rate: 80,
      },
    });

    const job = await dryRun(fileRows(), { update_existing: true });
    const totals = {
      rows: FILE_ROWS,
      create: 400,
      update: 1_000,
      skip: 600,
      error: 0,
    };
    expect((await rowsOf(job.id))[0]).toMatchObject({
      action: 'SKIP',
      entity_id: (
        await suite.prisma.laborOperation.findFirstOrThrow({
          where: { tenant_id: suite.tenant.tenantId, code: 'CAT-1' },
        })
      ).id,
    });
    await applyWithTotals(job, totals);

    const where = { tenant_id: suite.tenant.tenantId };
    expect(await suite.prisma.laborOperation.count({ where })).toBe(
      CATALOG_SIZE + 100 + 400,
    );
    expect(
      await suite.prisma.laborOperation.findFirst({
        where: { ...where, code: 'RECODED-99001' },
        select: { description: true },
      }),
    ).toEqual({ description: 'Operation 99001' });
    expect(
      await suite.prisma.laborOperation.count({
        where: { ...where, description: { startsWith: 'Changed ' } },
      }),
    ).toBe(500);
  }, 600_000);

  it('still rejects a code that conflicts with a mapping or belongs to another make', async () => {
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic Import',
      },
    });
    const seed = await dryRun(
      rowsFor([1, 3], (n) => ({
        external_id: `OP-${n}`,
        ...(n === 2 ? { make: 'Example Make' } : {}),
        code: `A${n}`,
        description: `Operation ${n}`,
      })),
    );
    await applyJob(seed.id);

    const job = await dryRun(
      rowsFor([1, 2], (n) => ({
        // Row 1: OP-1 is mapped to A1 but names the code of operation 3.
        external_id: n === 1 ? 'OP-1' : 'UNMAPPED',
        make: n === 1 ? '' : 'Other Make',
        code: n === 1 ? 'a3' : 'A2',
        description: 'Conflict',
      })),
      { labor_make_prefixes: { 'Other Make': 'EX-' } },
    );

    expect((await rowsOf(job.id)).map((row) => row.errors[0]?.code)).toEqual([
      'IMPORT_LABOR_CODE_CONFLICT',
      'IMPORT_LABOR_CODE_OTHER_MAKE',
    ]);
  });
});

describe('Labor package import with a large catalog (e2e)', () => {
  // The shared tenant cleanup does not know labor packages; registered first.
  afterEach(async () => {
    const where = { tenant_id: suite.tenant.tenantId };
    await suite.prisma.laborPackageVersion.deleteMany({ where });
    await suite.prisma.laborPackage.deleteMany({ where });
  });

  const suite: ReturnType<typeof setupImportE2eSuite> =
    setupImportE2eSuite('aut4314-package');
  const { dryRun, rowsOf } = createImportTestClient(suite, {
    entityType: 'LABOR_PACKAGE',
    sourceSystem: SOURCE,
    headers: ['external_id', 'code', 'name', 'version', 'valid_from'],
    auditEntityTypes: ['LaborPackage'],
  });

  it('dry-runs against more packages than the parameter limit', async () => {
    const tenantId = suite.tenant.tenantId;
    // One day for the stored versions and the file, so their validity overlaps.
    const validFrom = new Date().toISOString().slice(0, 10);
    await suite.prisma.importSource.create({
      data: { tenant_id: tenantId, key: SOURCE, label: 'Synthetic Import' },
    });
    await suite.basePrisma.$executeRaw`
      INSERT INTO labor_packages (id, tenant_id, code, name, "updatedAt")
      SELECT gen_random_uuid(), ${tenantId}, 'PKG-' || n, 'Package ' || n, now()
      FROM generate_series(1, ${CATALOG_SIZE}::int) AS n`;
    await suite.basePrisma.$executeRaw`ANALYZE labor_packages`;
    await suite.basePrisma.$executeRaw`
      INSERT INTO labor_package_versions
        (id, tenant_id, package_id, version, valid_from, "updatedAt")
      SELECT gen_random_uuid(), tenant_id, id, 1, ${validFrom}::date, now()
      FROM labor_packages WHERE tenant_id = ${tenantId}`;

    const job = await dryRun(
      [1, 2].map((version) => ({
        external_id: `PKG-V${version}`,
        code: 'pkg-7',
        name: 'Package 7',
        version: String(version),
        valid_from: validFrom,
      })),
    );

    const [existing, overlapping] = await rowsOf(job.id);
    const stored = await suite.prisma.laborPackageVersion.findFirstOrThrow({
      where: { tenant_id: tenantId, package: { code: 'PKG-7' } },
    });
    expect(existing).toMatchObject({ action: 'SKIP', entity_id: stored.id });
    expect(overlapping).toMatchObject({
      action: 'ERROR',
      errors: [
        expect.objectContaining({ code: 'IMPORT_PACKAGE_VERSION_OVERLAP' }),
      ],
    });
  }, 600_000);
});
