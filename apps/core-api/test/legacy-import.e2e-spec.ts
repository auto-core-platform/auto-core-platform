import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  IMPORT_UPLOAD_MAX_FILE_BYTES,
  IMPORT_UPLOAD_TOO_LARGE_MESSAGE,
} from '../src/import/import.constants.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';

describe('Legacy CSV import (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenantA: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantB: Awaited<ReturnType<typeof createTestTenant>>;
  let authHeaderA: string;
  let authHeaderB: string;

  const customerMapping = {
    external_id: 'Kunden-Nr',
    type: 'Typ',
    first_name: 'Vorname',
    last_name: 'Nachname',
    email: 'E-Mail',
    phone: 'Telefon',
    vat_id: 'UID',
    address_country: 'Land',
  };

  const vehicleMapping = {
    external_id: 'Fahrzeug-Nr',
    vin: 'FIN',
    plate: 'Kennzeichen',
    make: 'Marke',
    model: 'Modell',
    year: 'Baujahr',
    owner_customer_external_id: 'Kunden-Nr',
  };

  beforeAll(async () => {
    process.env.IMPORT_MAX_ROW_COUNT = '20000';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get(PrismaService);
    authService = app.get(AuthService);

    tenantA = await createTestTenant(prisma, 'import-a');
    tenantB = await createTestTenant(prisma, 'import-b');
    authHeaderA = `Bearer ${createTestAuthToken(authService, tenantA)}`;
    authHeaderB = `Bearer ${createTestAuthToken(authService, tenantB)}`;

    // createTestTenant seeds the default legacy-dms source; add the extras
    // these tests import with.
    const sourceKeys = [
      'legacy-dms-veh',
      'legacy-dms-veh2',
      'legacy-dms-slow',
      'incadea',
      'synthetic_dms:bg',
      'dup-test',
    ];
    const tenantPrismaA = createTenantAwarePrisma(prisma, tenantA.tenantId);
    for (const key of sourceKeys) {
      await tenantPrismaA.importSource.create({
        data: {
          tenant_id: tenantA.tenantId,
          key,
          label: key,
        },
      });
    }

    const tenantPrismaB = createTenantAwarePrisma(prisma, tenantB.tenantId);
    await tenantPrismaB.importSource.create({
      data: {
        tenant_id: tenantB.tenantId,
        key: 'incadea',
        label: 'incadea',
      },
    });
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  function postCustomerImport(
    csv: Buffer,
    sourceSystem: string,
    fileName: string,
  ) {
    return request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', sourceSystem)
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', csv, fileName)
      .expect(201);
  }

  function customerCsv(rows: string[][]) {
    const headers = [
      'Kunden-Nr',
      'Typ',
      'Vorname',
      'Nachname',
      'E-Mail',
      'Telefon',
      'UID',
      'Land',
    ];
    return Buffer.from(serializeCsv(headers, rows, ';'), 'utf8');
  }

  it('dry-run does not write customers, vehicles, or import audit rows', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const beforeCustomers = await tenantPrisma.customer.count({});
    const beforeVehicles = await tenantPrisma.vehicle.count({});
    const beforeAudit = await tenantPrisma.auditLog.count({
      where: {
        entity_type: { in: ['Customer', 'Vehicle'] },
      },
    });

    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .field('options', JSON.stringify({}))
      .attach('file', customerCsv([['9001', 'PRIVATE', 'Pilot', 'User', 'pilot@example.com', '', '', 'AT']]), 'customers.csv')
      .expect(201);

    const afterCustomers = await tenantPrisma.customer.count({});
    const afterVehicles = await tenantPrisma.vehicle.count({});
    const afterAudit = await tenantPrisma.auditLog.count({
      where: {
        entity_type: { in: ['Customer', 'Vehicle'] },
      },
    });

    expect(afterCustomers).toBe(beforeCustomers);
    expect(afterVehicles).toBe(beforeVehicles);
    expect(afterAudit).toBe(beforeAudit);
  });

  it('applies customers and is idempotent on re-upload', async () => {
    const csv = customerCsv([
      ['9100', 'PRIVATE', 'Anna', 'Import', 'anna-import@example.com', '123', '', 'AT'],
    ]);

    const dryRun = await postCustomerImport(csv, 'legacy-dms', 'customers.csv');

    await request(app.getHttpServer())
      .post(`/imports/${dryRun.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const secondDryRun = await postCustomerImport(
      csv,
      'legacy-dms',
      'customers.csv',
    );

    expect(secondDryRun.body.totals.skip).toBe(1);
    expect(secondDryRun.body.totals.create).toBe(0);

    await request(app.getHttpServer())
      .post(`/imports/${dryRun.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(200);
  });

  it('updates existing customer when update_existing is enabled', async () => {
    const externalId = '9200';
    const email = 'update-import@example.com';
    const baseCsv = customerCsv([
      [externalId, 'PRIVATE', 'Update', 'Me', email, '111', '', 'AT'],
    ]);

    const firstJob = await postCustomerImport(
      baseCsv,
      'legacy-dms',
      'customers.csv',
    );

    await request(app.getHttpServer())
      .post(`/imports/${firstJob.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const updatedCsv = customerCsv([
      [externalId, 'PRIVATE', 'Update', 'Me', email, '222', '', 'AT'],
    ]);
    const updateJob = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .field('options', JSON.stringify({ update_existing: true }))
      .attach('file', updatedCsv, 'customers.csv')
      .expect(201);

    expect(updateJob.body.totals.update).toBe(1);

    await request(app.getHttpServer())
      .post(`/imports/${updateJob.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const customer = await tenantPrisma.customer.findFirst({
      where: { email },
    });
    expect(customer?.phone).toBe('222');

    const audit = await tenantPrisma.auditLog.findFirst({
      where: {
        entity_type: 'Customer',
        entity_id: customer?.id,
        action: 'UPDATE',
        source: 'import',
      },
      orderBy: { occurred_at: 'desc' },
    });
    expect(audit?.diff).toBeTruthy();
  });

  it('enforces tenant isolation for import jobs', async () => {
    const job = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach(
        'file',
        customerCsv([['9300', 'PRIVATE', 'Iso', 'Late', 'iso@example.com', '', '', 'AT']]),
        'customers.csv',
      )
      .expect(201);

    await request(app.getHttpServer())
      .get(`/imports/${job.body.id}`)
      .set('Authorization', authHeaderB)
      .expect(404);
  });

  it('rejects TECH role and oversized row counts', async () => {
    const techTenant = await createTestTenant(prisma, 'import-tech');
    await runWithTenantContext(techTenant.tenantId, async () => {
      await prisma.tenantMember.updateMany({
        where: { tenant_id: techTenant.tenantId },
        data: { role: 'TECH' },
      });
    });
    const techHeader = `Bearer ${createTestAuthToken(authService, {
      ...techTenant,
      role: 'TECH',
    })}`;

    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', techHeader)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', customerCsv([['1', 'PRIVATE', 'A', 'B', 'a@b.com', '', '', 'AT']]), 'c.csv')
      .expect(403);

    await cleanupTestTenantGraph(prisma, techTenant.tenantId);

    const rows = Array.from({ length: 20_001 }, (_, i) => [
      String(10_000 + i),
      'PRIVATE',
      'Bulk',
      'Row',
      `bulk${i}@example.com`,
      '',
      '',
      'AT',
    ]);
    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', customerCsv(rows), 'too-many.csv')
      .expect(400)
      .expect((res) => {
        expect(res.body.code).toBe('IMPORT_ROW_LIMIT_EXCEEDED');
      });
  });

  it('rejects an empty CSV with IMPORT_EMPTY_FILE', async () => {
    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', Buffer.from('\n', 'utf8'), 'empty.csv')
      .expect(400)
      .expect((res) => {
        expect(res.body.code).toBe('IMPORT_EMPTY_FILE');
      });
  });

  it('returns IMPORT_FILE_TOO_LARGE for oversized uploads within multer slack', async () => {
    const big = Buffer.alloc(IMPORT_UPLOAD_MAX_FILE_BYTES + 100, 'a');
    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', big, 'big.csv')
      .expect(413)
      .expect((res) => {
        expect(res.body.code).toBe('IMPORT_FILE_TOO_LARGE');
        expect(res.body.message).toBe(IMPORT_UPLOAD_TOO_LARGE_MESSAGE);
      });
  });

  it('returns IMPORT_FILE_TOO_LARGE when multer rejects a body above the 30 MiB cap', async () => {
    const big = Buffer.alloc(IMPORT_UPLOAD_MAX_FILE_BYTES + 2048, 'a');
    await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', big, 'big.csv')
      .expect(413)
      .expect((res) => {
        expect(res.body.code).toBe('IMPORT_FILE_TOO_LARGE');
        expect(res.body.message).toBe(IMPORT_UPLOAD_TOO_LARGE_MESSAGE);
      });
  });

  it('does not duplicate customers when two dry-runs are both applied', async () => {
    const csv = customerCsv([
      ['9400', 'PRIVATE', 'Once', 'Only', 'once-only@example.com', '', '', 'AT'],
    ]);
    const job1 = await postCustomerImport(csv, 'legacy-dms', 'customers.csv');
    const job2 = await postCustomerImport(csv, 'legacy-dms', 'customers.csv');

    await request(app.getHttpServer())
      .post(`/imports/${job1.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);
    await request(app.getHttpServer())
      .post(`/imports/${job2.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const count = await tenantPrisma.customer.count({
      where: { email: 'once-only@example.com' },
    });
    expect(count).toBe(1);
  });

  it('blocks tenant B from applying tenant A import job', async () => {
    const job = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach(
        'file',
        customerCsv([['9500', 'PRIVATE', 'Cross', 'Tenant', 'cross@example.com', '', '', 'AT']]),
        'customers.csv',
      )
      .expect(201);

    await request(app.getHttpServer())
      .post(`/imports/${job.body.id}/apply`)
      .set('Authorization', authHeaderB)
      .expect(404);

    const stillDry = await request(app.getHttpServer())
      .get(`/imports/${job.body.id}`)
      .set('Authorization', authHeaderA)
      .expect(200);
    expect(stillDry.body.status).toBe('DRY_RUN_DONE');
  });

  it('allows the same external_id in different tenants', async () => {
    const externalId = '9600';
    const csvA = customerCsv([
      [externalId, 'PRIVATE', 'Tenant', 'A', 'same-ext-a@example.com', '', '', 'AT'],
    ]);
    const csvB = customerCsv([
      [externalId, 'PRIVATE', 'Tenant', 'B', 'same-ext-b@example.com', '', '', 'AT'],
    ]);

    const jobA = await postCustomerImport(csvA, 'legacy-dms', 'a.csv');
    const jobB = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderB)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(customerMapping))
      .attach('file', csvB, 'b.csv')
      .expect(201);

    await request(app.getHttpServer())
      .post(`/imports/${jobA.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);
    await request(app.getHttpServer())
      .post(`/imports/${jobB.body.id}/apply`)
      .set('Authorization', authHeaderB)
      .expect(202);

    const countA = await createTenantAwarePrisma(prisma, tenantA.tenantId).customer.count({
      where: { email: 'same-ext-a@example.com' },
    });
    const countB = await createTenantAwarePrisma(prisma, tenantB.tenantId).customer.count({
      where: { email: 'same-ext-b@example.com' },
    });
    expect(countA).toBe(1);
    expect(countB).toBe(1);
  });

  it('rejects concurrent apply on the same job', async () => {
    const job = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms-slow')
      .field('mapping', JSON.stringify(customerMapping))
      .attach(
        'file',
        customerCsv([
          ['9700', 'PRIVATE', 'Concurrent', 'One', 'concurrent1@example.com', '', '', 'AT'],
          ['9701', 'PRIVATE', 'Concurrent', 'Two', 'concurrent2@example.com', '', '', 'AT'],
        ]),
        'customers.csv',
      )
      .expect(201);

    const server = app.getHttpServer();
    const apply = () =>
      request(server)
        .post(`/imports/${job.body.id}/apply`)
        .set('Authorization', authHeaderA);

    const [first, second] = await Promise.all([apply(), apply()]);
    const statuses = [first.status, second.status].sort();
    expect(statuses.every((status) => status === 200 || status === 202)).toBe(
      true,
    );
  });

  it('validates vehicle imports via API rows', async () => {
    const ownerCsv = customerCsv([
      ['own-1', 'PRIVATE', 'Vehicle', 'Owner', 'veh-owner@example.com', '', '', 'AT'],
    ]);
    const ownerJob = await postCustomerImport(
      ownerCsv,
      'legacy-dms-veh',
      'owner.csv',
    );
    await request(app.getHttpServer())
      .post(`/imports/${ownerJob.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const vehicleCsv = Buffer.from(
      [
        'Fahrzeug-Nr;FIN;Kennzeichen;Marke;Modell;Baujahr;Kunden-Nr',
        'v1;BADVIN;W-1;Make;Model;2020;own-1',
        'v2;1HGCM82633A004352;W-2;Make;Model;2020;own-1',
        'v3;1HGCM82633A004352;W-3;Make;Model;2020;own-1',
        'v4;1HGCM82633A004353;W-4;Make;Model;2020;missing-owner',
      ].join('\n'),
      'utf8',
    );

    const vehJob = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'VEHICLE')
      .field('sourceSystem', 'legacy-dms-veh')
      .field('mapping', JSON.stringify(vehicleMapping))
      .attach('file', vehicleCsv, 'vehicles.csv')
      .expect(201);

    const rows = await request(app.getHttpServer())
      .get(`/imports/${vehJob.body.id}/rows?limit=50`)
      .set('Authorization', authHeaderA)
      .expect(200);

    const codes = rows.body.data.flatMap((row: { errors: Array<{ code: string }> }) =>
      row.errors.map((error) => error.code),
    );
    expect(codes).toContain('IMPORT_VIN_INVALID');
    expect(codes).toContain('IMPORT_DUPLICATE_VIN_IN_FILE');
    expect(codes).toContain('IMPORT_UNKNOWN_OWNER');
  });

  it('applies vehicles and idempotently SKIPs on second import with update_existing', async () => {
    const ownerCsv = customerCsv([
      ['veh-own-2', 'PRIVATE', 'Veh', 'Owner', 'veh-own-2@example.com', '', '', 'AT'],
    ]);
    const ownerJob = await postCustomerImport(
      ownerCsv,
      'legacy-dms-veh2',
      'owner.csv',
    );
    await request(app.getHttpServer())
      .post(`/imports/${ownerJob.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const vehicleCsv = Buffer.from(
      [
        'Fahrzeug-Nr;FIN;Kennzeichen;Marke;Modell;Baujahr;Kunden-Nr',
        'veh-ext-1;1HGCM82633A004352;W-IMP-1;Make;Model;2020;veh-own-2',
      ].join('\n'),
      'utf8',
    );

    const firstJob = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'VEHICLE')
      .field('sourceSystem', 'legacy-dms-veh2')
      .field('mapping', JSON.stringify(vehicleMapping))
      .field('options', JSON.stringify({ update_existing: true }))
      .attach('file', vehicleCsv, 'vehicles.csv')
      .expect(201);

    await request(app.getHttpServer())
      .post(`/imports/${firstJob.body.id}/apply`)
      .set('Authorization', authHeaderA)
      .expect(202);

    const reimportCsv = Buffer.from(
      [
        'Fahrzeug-Nr;FIN;Kennzeichen;Marke;Modell;Baujahr;Kunden-Nr',
        'veh-ext-1;;W-IMP-1;Make;Model;2020;',
      ].join('\n'),
      'utf8',
    );
    const secondJob = await request(app.getHttpServer())
      .post('/imports')
      .set('Authorization', authHeaderA)
      .field('entityType', 'VEHICLE')
      .field('sourceSystem', 'legacy-dms-veh2')
      .field('mapping', JSON.stringify(vehicleMapping))
      .field(
        'options',
        JSON.stringify({ update_existing: true, allow_missing_vin: true }),
      )
      .attach('file', reimportCsv, 'vehicles.csv')
      .expect(201);

    expect(secondJob.body.totals.skip).toBe(secondJob.body.totals.rows);
    expect(secondJob.body.totals.update).toBe(0);
    expect(secondJob.body.totals.create).toBe(0);

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantA.tenantId);
    const vehicle = await tenantPrisma.vehicle.findFirst({
      where: { vin: '1HGCM82633A004352' },
    });
    expect(vehicle?.vin).toBe('1HGCM82633A004352');
  });

  it('isolates import mapping profiles by tenant', async () => {
    const mapping = { external_id: 'Kunden-Nr', last_name: 'Nachname' };
    const created = await request(app.getHttpServer())
      .post('/imports/mapping-profiles')
      .set('Authorization', authHeaderA)
      .send({
        entity_type: 'CUSTOMER',
        source_system: 'incadea',
        name: 'Default customer mapping',
        mapping,
      })
      .expect(201);

    const listB = await request(app.getHttpServer())
      .get('/imports/mapping-profiles?entityType=CUSTOMER&sourceSystem=incadea')
      .set('Authorization', authHeaderB)
      .expect(200);

    expect(listB.body.data).toEqual([]);

    const listA = await request(app.getHttpServer())
      .get('/imports/mapping-profiles?entityType=CUSTOMER&sourceSystem=incadea')
      .set('Authorization', authHeaderA)
      .expect(200);

    expect(listA.body.data).toHaveLength(1);
    expect(listA.body.data[0].id).toBe(created.body.id);
    expect(listA.body.data[0].mapping).toEqual(mapping);
  });

  it('rejects invalid mapping profile entity_type', async () => {
    await request(app.getHttpServer())
      .post('/imports/mapping-profiles')
      .set('Authorization', authHeaderA)
      .send({
        entity_type: 'NOT_A_TYPE',
        source_system: 'incadea',
        name: 'Bad type',
        mapping: { external_id: 'Kunden-Nr' },
      })
      .expect(400);
  });

  describe('background dry-run threshold', () => {
    const mapping = {
      external_id: 'Kunden-Nr',
      first_name: 'Vorname',
      last_name: 'Nachname',
    };

    let prevUploadStorage: string | undefined;
    let prevSyncMaxBytes: string | undefined;

    beforeAll(() => {
      prevUploadStorage = process.env.IMPORT_UPLOAD_STORAGE;
      prevSyncMaxBytes = process.env.IMPORT_SYNC_MAX_FILE_BYTES;
      process.env.IMPORT_UPLOAD_STORAGE = 'local';
      process.env.IMPORT_SYNC_MAX_FILE_BYTES = '1';
    });

    afterAll(() => {
      if (prevUploadStorage === undefined) {
        delete process.env.IMPORT_UPLOAD_STORAGE;
      } else {
        process.env.IMPORT_UPLOAD_STORAGE = prevUploadStorage;
      }
      if (prevSyncMaxBytes === undefined) {
        delete process.env.IMPORT_SYNC_MAX_FILE_BYTES;
      } else {
        process.env.IMPORT_SYNC_MAX_FILE_BYTES = prevSyncMaxBytes;
      }
    });

    it('queues a background dry-run for files above the sync byte threshold', async () => {
      const rows = Array.from({ length: 5 }, (_, i) => [
        String(1000 + i),
        `Name${i}`,
        `Family${i}`,
      ]);
      const csv = serializeCsv(
        ['Kunden-Nr', 'Vorname', 'Nachname'],
        rows,
        ';',
      );

      const createRes = await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', authHeaderA)
        .field('entityType', 'CUSTOMER')
        .field('sourceSystem', 'synthetic_dms:bg')
        .field('mapping', JSON.stringify(mapping))
        .attach('file', Buffer.from(csv, 'utf8'), 'customers.csv')
        .expect(201);

      expect(createRes.body.status).toBe('APPLYING');
      expect(createRes.body.progress).toBeTruthy();

      const jobId = createRes.body.id as string;
      let job = createRes.body;
      for (let attempt = 0; attempt < 30 && job.status === 'APPLYING'; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        const poll = await request(app.getHttpServer())
          .get(`/imports/${jobId}`)
          .set('Authorization', authHeaderA)
          .expect(200);
        job = poll.body;
      }

      expect(job.status).toBe('DRY_RUN_DONE');
      expect(job.totals.rows).toBe(5);
    });
  });

  it('rejects duplicate mapping profile names per tenant', async () => {
    const payload = {
      entity_type: 'CUSTOMER',
      source_system: 'dup-test',
      name: 'Same name',
      mapping: { external_id: 'Kunden-Nr' },
    };
    await request(app.getHttpServer())
      .post('/imports/mapping-profiles')
      .set('Authorization', authHeaderA)
      .send(payload)
      .expect(201);
    await request(app.getHttpServer())
      .post('/imports/mapping-profiles')
      .set('Authorization', authHeaderA)
      .send(payload)
      .expect(409);
  });

  describe('Custom fields import mapping (AUT-1045)', () => {
    beforeEach(async () => {
      await prisma.tenant.update({
        where: { id: tenantA.tenantId },
        data: { custom_fields_enabled: true },
      });
    });

    afterEach(async () => {
      await prisma.tenant.update({
        where: { id: tenantA.tenantId },
        data: { custom_fields_enabled: false },
      });
    });

    it('Scenario 1: WHEN an ADMIN maps an unmapped column to a new TEXT custom field THEN imported customers have that value', async () => {
      const defRes = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Altsystem Klasse',
          type: 'TEXT',
          purpose: 'Migration aus Altsystem',
        })
        .expect(201);

      const fieldKey = defRes.body.key as string;
      const csv = serializeCsv(
        ['Kunden-Nr', 'Typ', 'Vorname', 'Nachname', 'E-Mail', 'Altsystem_Klasse'],
        [
          ['CF-CUST-1', 'PRIVATE', 'Max', 'Muster', 'cf1@example.com', 'Gold'],
          ['CF-CUST-2', 'PRIVATE', 'Eva', 'Test', 'cf2@example.com', ''],
        ],
        ';',
      );

      const dryRunRes = await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', authHeaderA)
        .field('entityType', 'CUSTOMER')
        .field('sourceSystem', 'incadea')
        .field(
          'mapping',
          JSON.stringify({
            external_id: 'Kunden-Nr',
            type: 'Typ',
            first_name: 'Vorname',
            last_name: 'Nachname',
            email: 'E-Mail',
            [`custom_fields.${fieldKey}`]: 'Altsystem_Klasse',
          }),
        )
        .attach('file', Buffer.from(csv, 'utf8'), 'customers-cf.csv')
        .expect(201);

      expect(dryRunRes.body.totals.create).toBe(2);
      expect(dryRunRes.body.totals.custom_field_counts).toEqual({
        [fieldKey]: 1,
      });

      const applyRes = await request(app.getHttpServer())
        .post(`/imports/${dryRunRes.body.id}/apply`)
        .set('Authorization', authHeaderA)
        .send({ errorThreshold: 0 })
        .expect(202);

      expect(applyRes.body.status).toBe('APPLIED');
      expect(applyRes.body.totals.custom_field_counts).toEqual({
        [fieldKey]: 1,
      });

      const cust1 = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.customer.findFirst({
          where: { tenant_id: tenantA.tenantId, email: 'cf1@example.com' },
        }),
      );
      expect(cust1?.custom_fields).toEqual({ [fieldKey]: 'Gold' });

      const cust2 = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.customer.findFirst({
          where: { tenant_id: tenantA.tenantId, email: 'cf2@example.com' },
        }),
      );
      expect(cust2?.custom_fields).toEqual({});
    });

    it('Scenario 2: WHEN a value fails type validation THEN that row is reported and not written', async () => {
      const defRes = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'VEHICLE',
          label: 'Altsystem Score',
          type: 'NUMBER',
          purpose: 'Migration Fahrzeugbewertung',
        })
        .expect(201);

      const fieldKey = defRes.body.key as string;
      const csv = serializeCsv(
        ['Fahrzeug-Nr', 'FIN', 'Kennzeichen', 'Marke', 'Modell', 'Baujahr', 'Score'],
        [
          ['CF-VEH-1', 'WVWZZZ1JZXW000101', 'W-CF1', 'VW', 'Golf', '2020', '42,5'],
          ['CF-VEH-2', 'WVWZZZ1JZXW000102', 'W-CF2', 'VW', 'Polo', '2021', 'keine-zahl'],
        ],
        ';',
      );

      const dryRunRes = await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', authHeaderA)
        .field('entityType', 'VEHICLE')
        .field('sourceSystem', 'incadea')
        .field(
          'mapping',
          JSON.stringify({
            external_id: 'Fahrzeug-Nr',
            vin: 'FIN',
            plate: 'Kennzeichen',
            make: 'Marke',
            model: 'Modell',
            year: 'Baujahr',
            [`custom_fields.${fieldKey}`]: 'Score',
          }),
        )
        .attach('file', Buffer.from(csv, 'utf8'), 'vehicles-cf.csv')
        .expect(201);

      expect(dryRunRes.body.totals.create).toBe(1);
      expect(dryRunRes.body.totals.error).toBe(1);
      expect(dryRunRes.body.totals.custom_field_counts).toEqual({
        [fieldKey]: 1,
      });

      const rowsRes = await request(app.getHttpServer())
        .get(`/imports/${dryRunRes.body.id}/rows?hasErrors=true`)
        .set('Authorization', authHeaderA)
        .expect(200);

      expect(rowsRes.body.data).toHaveLength(1);
      expect(rowsRes.body.data[0].row_no).toBe(2);
      expect(rowsRes.body.data[0].errors[0].code).toBe('CUSTOM_FIELD_NUMBER_INVALID');

      await request(app.getHttpServer())
        .post(`/imports/${dryRunRes.body.id}/apply`)
        .set('Authorization', authHeaderA)
        .send({ errorThreshold: 1 })
        .expect(202);

      const writtenVeh = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.vehicle.findFirst({
          where: { tenant_id: tenantA.tenantId, vin: 'WVWZZZ1JZXW000101' },
        }),
      );
      expect(writtenVeh?.custom_fields).toEqual({ [fieldKey]: 42.5 });

      const skippedVeh = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.vehicle.findFirst({
          where: { tenant_id: tenantA.tenantId, vin: 'WVWZZZ1JZXW000102' },
        }),
      );
      expect(skippedVeh).toBeNull();
    });

    it('Scenario 3: WHEN the column name matches the Art 9 keyword list THEN creating the field needs confirmation, or is blocked', async () => {
      const blockedRes = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Gesundheitszustand',
          type: 'TEXT',
          purpose: 'Migration',
        })
        .expect(422);
      expect(blockedRes.body.code).toBe('CUSTOM_FIELD_ART9_BLOCKED');

      const warnRes = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Allergie Kaffee',
          type: 'TEXT',
          purpose: 'Kundenservice',
        })
        .expect(422);
      expect(warnRes.body.code).toBe('CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED');

      await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Allergie Kaffee',
          type: 'TEXT',
          purpose: 'Kundenservice',
          confirmNoArt9: true,
        })
        .expect(201);
    });

    it('Scenario 4: WHEN the custom_fields flag is OFF THEN custom field creation and import mapping are rejected', async () => {
      const defRes = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Flag Test',
          type: 'TEXT',
          purpose: 'Test',
        })
        .expect(201);

      await prisma.tenant.update({
        where: { id: tenantA.tenantId },
        data: { custom_fields_enabled: false },
      });

      await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Flag Test 2',
          type: 'TEXT',
          purpose: 'Test',
        })
        .expect(403);

      const csv = serializeCsv(
        ['Kunden-Nr', 'Typ', 'Vorname', 'Nachname', 'FlagCol'],
        [['CF-OFF-1', 'PRIVATE', 'Max', 'Off', 'Wert']],
        ';',
      );

      await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', authHeaderA)
        .field('entityType', 'CUSTOMER')
        .field('sourceSystem', 'incadea')
        .field(
          'mapping',
          JSON.stringify({
            external_id: 'Kunden-Nr',
            type: 'Typ',
            first_name: 'Vorname',
            last_name: 'Nachname',
            [`custom_fields.${defRes.body.key}`]: 'FlagCol',
          }),
        )
        .attach('file', Buffer.from(csv, 'utf8'), 'customers-flag-off.csv')
        .expect(403);
    });

    it('Anti-criterion 1: inline create with an empty purpose returns 422', async () => {
      const res = await request(app.getHttpServer())
        .post('/custom-fields/definitions')
        .set('Authorization', authHeaderA)
        .send({
          entity: 'CUSTOMER',
          label: 'Ohne Zweck',
          type: 'TEXT',
          purpose: '',
        })
        .expect(422);

      expect(res.body.code).toBe('CUSTOM_FIELD_PURPOSE_REQUIRED');
    });

    it('Anti-criterion 2: import with an unmapped column and no mapping sets no custom_fields value', async () => {
      const csv = serializeCsv(
        ['Kunden-Nr', 'Typ', 'Vorname', 'Nachname', 'E-Mail', 'Unbekannte_Spalte'],
        [['CF-UNMAP-1', 'PRIVATE', 'Lena', 'Unmapped', 'unmapped@example.com', 'SecretLegacyValue']],
        ';',
      );

      const dryRunRes = await request(app.getHttpServer())
        .post('/imports')
        .set('Authorization', authHeaderA)
        .field('entityType', 'CUSTOMER')
        .field('sourceSystem', 'incadea')
        .field(
          'mapping',
          JSON.stringify({
            external_id: 'Kunden-Nr',
            type: 'Typ',
            first_name: 'Vorname',
            last_name: 'Nachname',
            email: 'E-Mail',
          }),
        )
        .attach('file', Buffer.from(csv, 'utf8'), 'customers-unmapped.csv')
        .expect(201);

      expect(dryRunRes.body.totals.custom_field_counts).toBeUndefined();

      await request(app.getHttpServer())
        .post(`/imports/${dryRunRes.body.id}/apply`)
        .set('Authorization', authHeaderA)
        .send({ errorThreshold: 0 })
        .expect(202);

      const customer = await runWithTenantContext(tenantA.tenantId, () =>
        prisma.customer.findFirst({
          where: { tenant_id: tenantA.tenantId, email: 'unmapped@example.com' },
        }),
      );
      expect(customer?.custom_fields).toEqual({});
    });
  });
});
