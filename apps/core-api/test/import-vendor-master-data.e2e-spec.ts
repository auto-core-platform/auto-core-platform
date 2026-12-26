process.env.API_KEY_PEPPER = Buffer.alloc(32, 1).toString('base64');

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { VENDOR_TEMPLATE } from '../src/import/import.templates.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { uploadVendorDryRun } from './helpers/vendor-import-upload.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

type Row = {
  action: string;
  errors: Array<{ code: string }> | null;
  warnings: Array<{ code: string }> | null;
};

/** AUT-3718: the supplier import fills the whole record; only the name is required. */
describe('Vendor import of the supplier record (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let other: Awaited<ReturnType<typeof createTestTenant>>;
  let adminHeader: string;

  const headers = VENDOR_TEMPLATE.fields.map((field) => field.label_de);
  const mapping = Object.fromEntries(
    VENDOR_TEMPLATE.fields.map((field) => [field.key, field.label_de]),
  );
  const full: Record<string, string> = {
    name: 'Muster Teilehandel GmbH',
    phone: '0732 123456',
    contact_name: 'Maria Muster',
    contact_email: 'maria.muster@example.com',
    address_country: 'Österreich',
    vat_id: 'ATU12345678',
    iban: 'AT61 1904 3002 3457 3201',
    bic: 'BKAUATWW',
    own_customer_number: '4711',
    payment_term_days: '30',
    skonto_days: '14',
    skonto_percent: '2,5',
  };

  function db(tenantId: string) {
    return createTenantAwarePrisma(prisma, tenantId);
  }

  async function dryRun(values: Array<Record<string, string>>) {
    const rows = values.map((value) =>
      VENDOR_TEMPLATE.fields.map((field) => value[field.key] ?? ''),
    );
    const jobId = await uploadVendorDryRun(
      app,
      adminHeader,
      mapping,
      headers,
      rows,
    );
    const list = await request(app.getHttpServer())
      .get(`/api/imports/${jobId}/rows`)
      .set('Authorization', adminHeader)
      .expect(200);
    return { jobId, rows: (list.body as { data: Row[] }).data };
  }

  async function apply(jobId: string) {
    await request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', adminHeader)
      .send({})
      .expect(202);
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'import-vendor-record');
    other = await createTestTenant(prisma, 'import-vendor-record-other');
    adminHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await cleanupTestTenantGraph(prisma, other.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('imports every record field and a row that has only a name', async () => {
    const planned = await dryRun([full, { name: 'Nur Name KG' }]);
    expect(planned.rows.map((row) => row.errors ?? [])).toEqual([[], []]);
    await apply(planned.jobId);

    const vendors = await db(tenant.tenantId).vendor.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: { name: 'asc' },
    });
    expect(vendors).toHaveLength(2);
    expect(vendors[0]).toMatchObject({
      name: full.name,
      account_number: null,
      phone: '0732 123456',
      contacts: [
        expect.objectContaining({
          name: 'Maria Muster',
          email: 'maria.muster@example.com',
        }),
      ],
      address_country: 'AT',
      vat_id: 'ATU12345678',
      iban: 'AT611904300234573201',
      bic: 'BKAUATWW',
      own_customer_number: '4711',
      payment_term_days: 30,
      skonto_days: 14,
    });
    expect(Number(vendors[0].skonto_percent)).toBe(2.5);
    expect(vendors[1]).toMatchObject({ name: 'Nur Name KG', iban: null });
  });

  it('warns about a look-alike of the own tenant only', async () => {
    const twin = {
      name: full.name,
      vat_id: 'ATU12345678',
      iban: 'AT611904300234573201',
    };
    await db(other.tenantId).vendor.create({
      data: { tenant_id: other.tenantId, ...twin },
    });
    const foreign = await dryRun([full]);
    expect(foreign.rows[0].warnings ?? []).toEqual([]);

    await db(tenant.tenantId).vendor.create({
      data: { tenant_id: tenant.tenantId, ...twin },
    });
    const own = await dryRun([full]);
    expect(own.rows[0].warnings?.map((issue) => issue.code)).toEqual([
      'IMPORT_VENDOR_SAME_NAME',
      'IMPORT_VENDOR_SAME_VAT_ID',
      'IMPORT_VENDOR_SAME_IBAN',
    ]);
  });

  it('reports invalid values as row errors and writes nothing for them', async () => {
    const planned = await dryRun([
      { name: 'Falsch KG', iban: 'AT00', address_country: 'XX' },
    ]);

    expect(planned.rows[0].action).toBe('ERROR');
    expect(planned.rows[0].errors?.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['VENDOR_IBAN_INVALID', 'IMPORT_VALUE_INVALID']),
    );
  });
});
