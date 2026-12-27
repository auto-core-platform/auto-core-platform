import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { ApiRootModule } from '../src/api-root.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { buildCanonicalMigrationIdentityMapping } from '../src/import/canonical-migration-preset.js';
import { CANONICAL_MIGRATION_PRESET_NAME } from '../src/import/canonical-migration.constants.js';
import {
  CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM,
  seedCanonicalMigrationImportPresets,
} from '../src/prisma/fixtures/canonical-migration-import-presets.fixture.js';
import { parseMigrationManifestJson } from '../src/import/migration-manifest.validator.js';
import { countDryRunWarningRows } from './helpers/canonical-migration-fixture-dry-run-check.js';
import {
  dryRunCanonicalMigrationCustomers,
  dryRunCanonicalMigrationVehicles,
} from './helpers/canonical-migration-fixture-totals.js';

describe('Canonical migration CSV import (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let authHeader: string;

  const migrationFixtureDir = join(
    process.cwd(),
    'test/fixtures/migration-csv-v1',
  );

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [ApiRootModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
    tenant = await createTestTenant(prisma, 'canonical-migration-import');
    authHeader = `Bearer ${createTestAuthToken(authService, tenant)}`;

    // Create the import source used by canonical migration fixtures
    await createTenantAwarePrisma(prisma, tenant.tenantId).importSource.create({
      data: {
        tenant_id: tenant.tenantId,
        key: CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM,
        label: 'Synthetic DMS Fixture',
        is_default: true,
      },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('dry-runs synthetic customers with the v1 preset', async () => {
    const job = await dryRunCanonicalMigrationCustomers(app, authHeader).expect(
      201,
    );
    expect(job.body.totals).toMatchObject({
      rows: 8,
      create: 8,
      error: 0,
      skip: 0,
      update: 0,
    });
  });

  it('dry-runs synthetic vehicles with the v1 preset', async () => {
    const ownerCsv = serializeCsv(
      [
        'external_id',
        'type',
        'company_name',
        'first_name',
        'last_name',
        'email',
        'phone',
        'vat_id',
        'address_street',
        'address_zip',
        'address_city',
        'address_country',
        'salutation',
        'title',
        'title_suffix',
        'letter_salutation',
        'block_level',
        'block_reason',
        'payment_terms_days',
        'payment_terms_text',
        'bill_to_external_id',
        'labor_price_group_code',
        'last_activity_date',
        'has_open_matters',
        'privacy_objection',
        'mail_stop',
        'anonymized',
      ],
      [
        [
          'cust-001',
          'PRIVATE',
          '',
          'Erika',
          'Müller',
          'erika.mueller@example.invalid',
          '',
          '',
          '',
          '',
          '',
          'AT',
          '',
          '',
          '',
          '',
          'NONE',
          '',
          '',
          '',
          '',
          '',
          '2025-06-01',
          'false',
          'false',
          'false',
          'false',
        ],
        [
          'cust-002',
          'COMPANY',
          'Synth Fleet GmbH',
          '',
          '',
          'fleet@example.invalid',
          '',
          '',
          '',
          '',
          '',
          'AT',
          '',
          '',
          '',
          '',
          'NONE',
          '',
          '',
          '',
          '',
          '',
          '2024-01-15',
          'true',
          'false',
          'false',
          'false',
        ],
      ],
      ',',
    );
    const applyJob = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(buildCanonicalMigrationIdentityMapping('CUSTOMER')),
      )
      .attach('file', Buffer.from(ownerCsv, 'utf8'), 'customers.csv')
      .expect(201);
    await request(app.getHttpServer())
      .post(`/imports/${applyJob.body.id}/apply`)
      .set('Authorization', authHeader)
      .expect(202);

    const manifest = parseMigrationManifestJson(
      readFileSync(join(migrationFixtureDir, 'manifest.json')),
    );
    const vehiclesCsv = readFileSync(join(migrationFixtureDir, 'vehicles.csv'));

    const job = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'VEHICLE')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(buildCanonicalMigrationIdentityMapping('VEHICLE')),
      )
      .field(
        'options',
        JSON.stringify({
          migration_manifest: manifest,
          allow_missing_vin: true,
        }),
      )
      .attach('file', vehiclesCsv, 'vehicles.csv')
      .expect(201);

    expect(job.body.totals).toMatchObject({
      rows: 6,
      create: 3,
      error: 3,
      skip: 0,
      update: 0,
    });
    const rows = await request(app.getHttpServer())
      .get(`/imports/${job.body.id}/rows`)
      .set('Authorization', authHeader)
      .expect(200);
    const warnings: { code: string; params?: { columns: string } }[][] =
      rows.body.data.map((row: { warnings?: unknown[] }) => row.warnings ?? []);
    // AUT-4313: inventory_role is filled on every row and not imported.
    expect(
      warnings.map((list) =>
        list.find((w) => w.code === 'IMPORT_COLUMN_NOT_IMPORTED'),
      ),
    ).toEqual(
      Array(6).fill(
        expect.objectContaining({ params: { columns: 'inventory_role' } }),
      ),
    );
    // AUT-3490: veh-001 and veh-002 carry the same plate; the other row warns about its VIN.
    expect(
      warnings
        .flatMap((list) => list.map((w) => w.code))
        .filter((code) => code !== 'IMPORT_COLUMN_NOT_IMPORTED')
        .sort(),
    ).toEqual(['IMPORT_DUPLICATE_PLATE_IN_FILE', 'IMPORT_VIN_CHECK_DIGIT']);
  });

  it('lists the Canonical migration CSV v1 preset for the fixture namespace', async () => {
    await request(app.getHttpServer())
      .post('/imports/mapping-profiles')
      .set('Authorization', authHeader)
      .send({
        entity_type: 'CUSTOMER',
        source_system: CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM,
        name: CANONICAL_MIGRATION_PRESET_NAME,
        mapping: buildCanonicalMigrationIdentityMapping('CUSTOMER'),
      })
      .expect(201);

    const list = await request(app.getHttpServer())
      .get(
        `/imports/mapping-profiles?entityType=CUSTOMER&sourceSystem=${encodeURIComponent(CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)}`,
      )
      .set('Authorization', authHeader)
      .expect(200);

    expect(
      list.body.data.some(
        (profile: { name: string }) =>
          profile.name === CANONICAL_MIGRATION_PRESET_NAME,
      ),
    ).toBe(true);
  });

  it('lets a fresh tenant select the documented canonical source', async () => {
    const freshTenant = await createTestTenant(
      prisma,
      'canonical-migration-fresh',
    );
    try {
      await seedCanonicalMigrationImportPresets(
        createTenantAwarePrisma(prisma, freshTenant.tenantId),
        freshTenant.tenantId,
      );
      const freshHeader = `Bearer ${createTestAuthToken(authService, freshTenant)}`;

      const sources = await request(app.getHttpServer())
        .get('/imports/sources')
        .set('Authorization', freshHeader)
        .expect(200);
      expect(
        sources.body.data.map((source: { key: string }) => source.key),
      ).toContain(CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM);

      const manifest = parseMigrationManifestJson(
        readFileSync(join(migrationFixtureDir, 'manifest.json')),
      );
      expect(manifest.source_system).toBe(
        CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM,
      );

      await dryRunCanonicalMigrationCustomers(app, freshHeader).expect(201);

      const profiles = await request(app.getHttpServer())
        .get(
          `/imports/mapping-profiles?entityType=CUSTOMER&sourceSystem=${encodeURIComponent(CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)}`,
        )
        .set('Authorization', freshHeader)
        .expect(200);
      expect(
        profiles.body.data.some(
          (profile: { name: string }) =>
            profile.name === CANONICAL_MIGRATION_PRESET_NAME,
        ),
      ).toBe(true);
    } finally {
      await cleanupTestTenantGraph(prisma, freshTenant.tenantId);
    }
  });

  it('imports vendors then parts with supersession, core attribute, and idempotent re-run', async () => {
    const vendorCsv = readFileSync(join(migrationFixtureDir, 'vendors.csv'));
    const vendorDryRun = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'VENDOR')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(buildCanonicalMigrationIdentityMapping('VENDOR')),
      )
      .attach('file', vendorCsv, 'vendors.csv')
      .expect(201);

    expect(vendorDryRun.body.totals).toMatchObject({
      rows: 2,
      create: 2,
      error: 0,
    });

    const vendorApply = await request(app.getHttpServer())
      .post(`/imports/${vendorDryRun.body.id}/apply`)
      .set('Authorization', authHeader)
      .send({})
      .expect(202);
    expect(vendorApply.body.status).toBe('APPLIED');

    const partCsv = readFileSync(join(migrationFixtureDir, 'parts.csv'));
    const partDryRun = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'PART')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(buildCanonicalMigrationIdentityMapping('PART')),
      )
      .attach('file', partCsv, 'parts.csv')
      .expect(201);

    expect(partDryRun.body.totals).toMatchObject({
      rows: 3,
      create: 3,
      error: 0,
    });

    const partApply = await request(app.getHttpServer())
      .post(`/imports/${partDryRun.body.id}/apply`)
      .set('Authorization', authHeader)
      .send({})
      .expect(202);
    expect(partApply.body.status).toBe('APPLIED');

    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const oldPart = await tenantPrisma.catalogItem.findFirst({
      where: { sku: 'EX-1001' },
      include: { vendorArticles: true },
    });
    const newPart = await tenantPrisma.catalogItem.findFirst({
      where: { sku: 'EX-1002' },
    });
    const corePart = await tenantPrisma.catalogItem.findFirst({
      where: { sku: 'EX-2001' },
    });

    expect(oldPart?.superseded_by_id).toBe(newPart?.id);
    expect(oldPart?.vendorArticles).toHaveLength(1);
    expect(corePart?.specs).toEqual({
      is_core_part: true,
      core_charge_net: 35,
    });

    const rerunParts = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'PART')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(buildCanonicalMigrationIdentityMapping('PART')),
      )
      .attach('file', partCsv, 'parts.csv')
      .expect(201);

    expect(rerunParts.body.totals).toMatchObject({
      rows: 3,
      create: 0,
      update: 0,
      skip: 3,
      error: 0,
    });

    const stockCsv = readFileSync(
      join(migrationFixtureDir, 'stock_opening.csv'),
    );
    const stockDryRun = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeader)
      .field('entityType', 'STOCK_OPENING_BALANCE')
      .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
      .field(
        'mapping',
        JSON.stringify(
          buildCanonicalMigrationIdentityMapping('STOCK_OPENING_BALANCE'),
        ),
      )
      .field(
        'options',
        JSON.stringify({
          migration_manifest: parseMigrationManifestJson(
            readFileSync(join(migrationFixtureDir, 'manifest.json')),
          ),
        }),
      )
      .attach('file', stockCsv, 'stock_opening.csv')
      .expect(201);

    expect(stockDryRun.body.totals).toMatchObject({
      rows: 3,
      create: 2,
      skip: 1,
      error: 0,
      stock_value: { total: '78.00', control: '78.00', difference: '0.00' },
    });
  });

  it('isolates vendor and part imports across tenants', async () => {
    const otherTenant = await createTestTenant(
      prisma,
      'canonical-migration-other',
    );
    try {
      await createTenantAwarePrisma(
        prisma,
        otherTenant.tenantId,
      ).importSource.create({
        data: {
          tenant_id: otherTenant.tenantId,
          key: CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM,
          label: 'Synthetic DMS Fixture',
          is_default: true,
        },
      });
      const otherHeader = `Bearer ${createTestAuthToken(authService, otherTenant)}`;
      const partCsv = readFileSync(join(migrationFixtureDir, 'parts.csv'));
      const otherDryRun = await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', otherHeader)
        .field('entityType', 'PART')
        .field('sourceSystem', CANONICAL_MIGRATION_FIXTURE_SOURCE_SYSTEM)
        .field(
          'mapping',
          JSON.stringify(buildCanonicalMigrationIdentityMapping('PART')),
        )
        .attach('file', partCsv, 'parts.csv')
        .expect(201);

      expect(otherDryRun.body.totals).toMatchObject({
        rows: 3,
        create: 3,
        skip: 0,
        update: 0,
      });
    } finally {
      await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    }
  });
});
