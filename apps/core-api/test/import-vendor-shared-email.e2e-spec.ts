process.env.API_KEY_PEPPER = Buffer.alloc(32, 1).toString('base64');

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

/** AUT-3705: a shared e-mail never renames a supplier; the account number decides. */
describe('Vendor import with a shared e-mail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let adminHeader: string;
  let holderId: string;

  const email = 'office@mueller-teile.example';
  const headers = [
    'Lieferanten-Nr',
    'Name',
    'Kontonummer',
    'E-Mail',
    'Strasse',
    'Marken',
  ];
  const mapping = {
    external_id: 'Lieferanten-Nr',
    name: 'Name',
    account_number: 'Kontonummer',
    email: 'E-Mail',
    address_street: 'Strasse',
    supported_brands: 'Marken',
  };
  const otherFirm = [
    'L9',
    'Ganz andere Firma KG',
    '990001',
    email,
    'Neugasse 2',
    '[]',
  ];

  function db() {
    return createTenantAwarePrisma(prisma, tenant.tenantId);
  }

  async function dryRun(row: string[]) {
    const csv = serializeCsv(headers, [row], ';');
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', adminHeader)
      .field('entityType', 'VENDOR')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(mapping))
      .field('options', JSON.stringify({ update_existing: true }))
      .attach('file', Buffer.from(csv, 'utf8'), 'vendors.csv')
      .expect(201);
    return response.body as { id: string };
  }

  async function apply(jobId: string, body: object = {}) {
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', adminHeader)
      .send(body)
      .expect(202);
  }

  async function holder() {
    return db().vendor.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, id: holderId },
      include: { supportedBrands: { select: { name: true } } },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'import-vendor-email');
    adminHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    const brand = await db().brand.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Bosch',
        normalized_name: 'bosch',
      },
    });
    const created = await db().vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Teile Müller GmbH',
        account_number: '70001',
        email,
        address_street: 'Werkstraße 1',
        vat_id: 'ATU12345678',
        supportedBrands: { connect: [{ id: brand.id }] },
      },
    });
    holderId = created.id;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('creates an own supplier without a choice and leaves the holder untouched', async () => {
    const job = await dryRun(otherFirm);
    const rows = await request(app.getHttpServer())
      .get(`/api/imports/${job.id}/rows`)
      .set('Authorization', adminHeader)
      .expect(200);
    expect(rows.body.data[0]).toMatchObject({
      action: 'CREATE',
      normalized: {
        name_change: {
          from: 'Teile Müller GmbH',
          to: 'Ganz andere Firma KG',
        },
      },
    });

    await apply(job.id);

    expect(await holder()).toMatchObject({
      name: 'Teile Müller GmbH',
      account_number: '70001',
      address_street: 'Werkstraße 1',
      vat_id: 'ATU12345678',
      supportedBrands: [{ name: 'Bosch' }],
    });
    expect(
      await db().vendor.findMany({
        where: { tenant_id: tenant.tenantId, account_number: '990001' },
        select: { name: true, email: true },
      }),
    ).toEqual([{ name: 'Ganz andere Firma KG', email }]);
  });

  it('stays on the own supplier when the same file is imported again', async () => {
    await apply((await dryRun(otherFirm)).id);
    await apply((await dryRun(otherFirm)).id);

    expect(
      await db().vendor.count({ where: { tenant_id: tenant.tenantId } }),
    ).toBe(2);
    expect((await holder()).name).toBe('Teile Müller GmbH');
  });

  it('reports a conflict when supplier number and account number differ', async () => {
    await apply((await dryRun(otherFirm)).id);
    const job = await dryRun([
      'L9',
      'Ganz andere Firma KG',
      '70001',
      email,
      '',
      '',
    ]);
    const rows = await request(app.getHttpServer())
      .get(`/api/imports/${job.id}/rows`)
      .set('Authorization', adminHeader)
      .expect(200);

    expect(rows.body.data[0]).toMatchObject({
      action: 'ERROR',
      errors: [expect.objectContaining({ code: 'IMPORT_NATURAL_KEY_CONFLICT' })],
    });
    expect((await holder()).name).toBe('Teile Müller GmbH');
  });

  it('updates the holder on "same supplier" and keeps values behind blank cells', async () => {
    const job = await dryRun([
      'L9',
      'Teile Müller KG',
      '990001',
      email,
      '',
      '',
    ]);
    await apply(job.id, { same_customer_row_numbers: [1] });

    expect(await holder()).toMatchObject({
      name: 'Teile Müller KG',
      account_number: '990001',
      address_street: 'Werkstraße 1',
      supportedBrands: [{ name: 'Bosch' }],
    });
    expect(
      await db().vendor.count({ where: { tenant_id: tenant.tenantId } }),
    ).toBe(1);
  });
});
