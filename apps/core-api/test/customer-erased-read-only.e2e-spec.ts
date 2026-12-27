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

describe('An erased customer is read-only and can be erased again (AUT-4698, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let adminHeader: string;

  const api = () => request(app.getHttpServer());

  async function importPerson() {
    const csv = serializeCsv(
      ['Kunden-Nr', 'Vorname', 'Nachname', 'E-Mail'],
      [['K1', 'Erika', 'Muster', 'erika@example.com']],
      ';',
    );
    const job = await api()
      .post('/api/imports')
      .set('Authorization', adminHeader)
      .field('entityType', 'CUSTOMER')
      .field('sourceSystem', 'legacy-dms')
      .field(
        'mapping',
        JSON.stringify({
          external_id: 'Kunden-Nr',
          first_name: 'Vorname',
          last_name: 'Nachname',
          email: 'E-Mail',
        }),
      )
      .field('options', JSON.stringify({ update_existing: true }))
      .attach('file', Buffer.from(csv, 'utf8'), 'customers.csv')
      .expect(201);
    const jobId = (job.body as { id: string }).id;
    const rows = await api()
      .get(`/api/imports/${jobId}/rows`)
      .set('Authorization', adminHeader)
      .expect(200);
    await api()
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', adminHeader)
      .send({})
      .expect(202);
    return rows.body.data;
  }

  const customers = () =>
    prisma.customer.findMany({ where: { tenant_id: tenant.tenantId } });

  async function importedAndErased() {
    await importPerson();
    const [{ id }] = await customers();
    await api()
      .post(`/api/customers/${id}/erase`)
      .set('Authorization', adminHeader)
      .expect(201);
    return id;
  }

  const emptyRecord = {
    first_name: 'Anonymisiert',
    last_name: 'Kunde',
    email: null,
  };

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'aut4698');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    adminHeader = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('import with "update existing" leaves the record empty, lists the row and creates no customer', async () => {
    const id = await importedAndErased();

    const rows = await importPerson();

    expect(rows).toEqual([
      expect.objectContaining({
        action: 'SKIP',
        warnings: [
          expect.objectContaining({ code: 'IMPORT_CUSTOMER_ERASED' }),
        ],
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain('erika@example.com');
    expect(await customers()).toEqual([
      expect.objectContaining({ id, ...emptyRecord }),
    ]);
  });

  it('refuses an edit through the API and writes nothing', async () => {
    const id = await importedAndErased();

    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    for (const [method, path, body] of [
      ['patch', `/api/customers/${id}`, { email: 'erika@example.com' }],
      ['patch', `/api/customers/${id}/payment-terms`, { payment_terms_days: 14 }],
      [
        'put',
        `/api/customers/${id}/e-invoice-recipient`,
        {
          legal_entity_id: legalEntity.id,
          customer_type: 'B2C',
          electronic_address: 'erika@example.com',
          electronic_address_scheme: 'EM',
        },
      ],
      [
        'post',
        `/api/customers/${id}/consent-grants`,
        {
          expected_revision: 0,
          idempotency_key: 'aut4698-grant-1',
          template_version_id: '00000000-0000-4000-8000-000000000001',
          grants: [{ purpose: 'NEWSLETTER', channel: 'EMAIL' }],
        },
      ],
    ] as const) {
      const response = await api()
        [method](path)
        .set('Authorization', adminHeader)
        .send(body)
        .expect(409);
      expect(response.body.code).toBe('CUSTOMER_ERASED');
    }

    expect(await customers()).toEqual([
      expect.objectContaining({ ...emptyRecord, payment_terms_days: null }),
    ]);
    expect(
      await prisma.eInvoiceRecipientRequirement.count({
        where: { tenant_id: tenant.tenantId },
      }),
    ).toBe(0);
  });

  it('refuses a merge with an erased record on either side', async () => {
    const id = await importedAndErased();
    const other = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Hans',
        last_name: 'Andere',
      },
    });

    for (const [source, target] of [
      [id, other.id],
      [other.id, id],
    ]) {
      const response = await api()
        .post(`/api/customers/${source}/merge`)
        .set('Authorization', adminHeader)
        .send({ targetCustomerId: target })
        .expect(409);
      expect(response.body.code).toBe('CUSTOMER_MERGE_ERASED');
    }
  });

  it('erases a record that was filled again before the fix, once a person confirms', async () => {
    const id = await importedAndErased();
    // What the old import did.
    await prisma.customer.update({
      where: { id },
      data: {
        first_name: 'Erika',
        last_name: 'Muster',
        email: 'erika@example.com',
      },
    });
    const status = () =>
      api()
        .get(`/api/customers/${id}/erasure-status`)
        .set('Authorization', adminHeader)
        .expect(200);
    expect((await status()).body).toMatchObject({
      erased: false,
      dataReturned: true,
    });

    const erase = await api()
      .post(`/api/customers/${id}/erase`)
      .set('Authorization', adminHeader)
      .expect(201);

    expect(erase.body).toMatchObject({ already_erased: false });
    expect(await customers()).toEqual([expect.objectContaining(emptyRecord)]);
    expect((await status()).body).toMatchObject({
      erased: true,
      dataReturned: false,
    });
  });
});
