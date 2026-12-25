import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { vin } from './helpers/vehicle-stock-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Vehicle purchase contract (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let other: Awaited<ReturnType<typeof createE2eTenant>>;
  let sellerId: string;
  const archive = createInMemoryPdfArchive();

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(PdfStorage).useValue(archive),
    );
    basePrisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, basePrisma, 'purchase-contract');
    other = await createE2eTenant(app, basePrisma, 'purchase-contract-b');
    await seedReadySellerAndAccountingProfile(tenant.prisma, tenant.tenantId);
    const seller = await tenant.prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Private',
        last_name: 'Seller',
        type: 'PRIVATE',
        address_street: 'Verkäufergasse 2',
        address_zip: '1020',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    sellerId = seller.id;
  });

  afterAll(async () => {
    if (tenant) await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    if (other) await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    token = tenant.authToken,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);

  it('keeps every printed version of a changed purchase readable, per tenant', async () => {
    const purchase = await call('post', '/vehicle-purchases')
      .send({
        seller_type: 'CUSTOMER',
        customer_id: sellerId,
        vin: vin('CONTRACT1'),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        mileage: 85000,
        purchase_price: 10000,
      })
      .expect(201);
    const base = `/vehicle-purchases/${purchase.body.id}/purchase-contract`;

    await call('put', `${base}/details`)
      .send({
        payment_way: 'BANK_TRANSFER',
        loan_open: true,
        loan_bank: 'Testbank',
        loan_amount: 2500.5,
        key_count: 2,
      })
      .expect(200);
    const first = await call('post', `${base}/versions`).expect(201);
    expect(
      first.body.versions.map((v: { version: number }) => v.version),
    ).toEqual([1]);
    expect(first.body.details.loan_amount).toBe('2500.50');

    await call('patch', `/vehicle-purchases/${purchase.body.id}`)
      .send({ purchase_price: 9500 })
      .expect(200);
    const changed = await call('get', base).expect(200);
    expect(changed.body.up_to_date).toBe(false);

    const second = await call('post', `${base}/versions`).expect(201);
    expect(
      second.body.versions.map((v: { version: number }) => v.version),
    ).toEqual([2, 1]);
    expect(second.body.up_to_date).toBe(true);

    for (const version of [1, 2]) {
      const pdf = await call('get', `${base}/versions/${version}/pdf`)
        .expect(200)
        .expect('Content-Type', /application\/pdf/);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }

    await call('get', base, other.authToken).expect(404);
    await call('get', `${base}/versions/1/pdf`, other.authToken).expect(404);
  });
});
