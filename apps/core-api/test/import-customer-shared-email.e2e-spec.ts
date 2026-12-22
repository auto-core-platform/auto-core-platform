process.env.API_KEY_PEPPER = Buffer.alloc(32, 1).toString('base64');

import { INestApplication } from '@nestjs/common';
import { ImportEntityType } from '@prisma/client';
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

/** AUT-3476: two persons with one family e-mail; the customer number decides. */
describe('Customer import with a shared e-mail (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let adminHeader: string;

  const email = 'familie.mayr@example.com';
  const mapping = {
    external_id: 'Kunden-Nr',
    first_name: 'Vorname',
    last_name: 'Nachname',
    email: 'E-Mail',
  };

  async function dryRun(rows: string[][]) {
    const csv = serializeCsv(
      ['Kunden-Nr', 'Vorname', 'Nachname', 'E-Mail'],
      rows,
      ';',
    );
    const response = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', adminHeader)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field('mapping', JSON.stringify(mapping))
      .field('options', JSON.stringify({ update_existing: true }))
      .attach('file', Buffer.from(csv, 'utf8'), 'customers.csv')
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

  async function customers() {
    const rows = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).customer.findMany({
      where: { tenant_id: tenant.tenantId },
      orderBy: { first_name: 'asc' },
      select: { id: true, first_name: true, email: true },
    });
    return rows;
  }

  async function customerIdOf(externalId: string) {
    const found = await createTenantAwarePrisma(
      prisma,
      tenant.tenantId,
    ).externalIdMapping.findFirstOrThrow({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: ImportEntityType.CUSTOMER,
        external_id: externalId,
      },
    });
    return found.entity_id;
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'import-shared-email');
    adminHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('imports both persons of one file as separate customers', async () => {
    const job = await dryRun([
      ['K1', 'Anna', 'Mayr', email],
      ['K2', 'Bernd', 'Mayr', email],
    ]);
    await apply(job.id);

    expect(await customers()).toEqual([
      expect.objectContaining({ first_name: 'Anna', email }),
      expect.objectContaining({ first_name: 'Bernd', email: null }),
    ]);
    expect(await customerIdOf('K1')).not.toBe(await customerIdOf('K2'));
  });

  it('keeps the first customer when the second number arrives later without a choice', async () => {
    await apply((await dryRun([['K1', 'Anna', 'Mayr', email]])).id);
    await apply((await dryRun([['K2', 'Bernd', 'Mayr', email]])).id);

    expect(await customers()).toEqual([
      expect.objectContaining({ first_name: 'Anna', email }),
      expect.objectContaining({ first_name: 'Bernd', email: null }),
    ]);

    // Re-import of K2 stays on Bernd and never takes the shared e-mail.
    await apply((await dryRun([['K2', 'Bernd', 'Mayr', email]])).id);
    expect(await customers()).toHaveLength(2);
  });

  it('merges into the named customer only when "same customer" is chosen', async () => {
    await apply((await dryRun([['K1', 'Anna', 'Mayr', email]])).id);
    const job = await dryRun([['K2', 'Bernd', 'Mayr', email]]);
    await apply(job.id, { same_customer_row_numbers: [1] });

    expect(await customers()).toEqual([
      expect.objectContaining({ first_name: 'Bernd', email }),
    ]);
    expect(await customerIdOf('K2')).toBe(await customerIdOf('K1'));
  });

  it("removes an erased e-mail holder from the other person's import row", async () => {
    await apply((await dryRun([['K1', 'Anna', 'Mayr', email]])).id);
    const job = await dryRun([['K2', 'Bernd', 'Mayr', email]]);
    await apply(job.id);

    await request(app.getHttpServer())
      .post(`/api/customers/${await customerIdOf('K1')}/erase`)
      .set('Authorization', adminHeader)
      .expect(201);

    const rows = await request(app.getHttpServer())
      .get(`/api/imports/${job.id}/rows`)
      .set('Authorization', adminHeader)
      .expect(200);
    expect(rows.body.data[0].normalized).toMatchObject({ first_name: 'Bernd' });
    expect(JSON.stringify(rows.body)).not.toContain('Anna');
  });
});
