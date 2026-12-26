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
  const configuredBucket = process.env.INVOICE_PDF_BUCKET;

  beforeAll(async () => {
    // The signed copy is recorded in the shared PDF bucket; CI configures none.
    process.env.INVOICE_PDF_BUCKET = 'e2e-pdf-archive';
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
    if (configuredBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = configuredBucket;
  });

  const call = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    token = tenant.authToken,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);

  /** A draft purchase from the private seller with an open loan declared. */
  async function purchaseWithLoan(tag: string, loanAmount: number) {
    const purchase = await call('post', '/vehicle-purchases')
      .send({
        seller_type: 'CUSTOMER',
        customer_id: sellerId,
        vin: vin(tag),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        mileage: 85000,
        purchase_price: 10000,
      })
      .expect(201);
    const id = purchase.body.id as string;
    const base = `/vehicle-purchases/${id}/purchase-contract`;
    await call('put', `${base}/details`)
      .send({
        payment_way: 'BANK_TRANSFER',
        loan_open: true,
        loan_bank: 'Testbank',
        loan_amount: loanAmount,
        key_count: 2,
      })
      .expect(200);
    return { id, base };
  }

  const versionsOf = (body: { versions: { version: number }[] }) =>
    body.versions.map((row) => row.version);

  const upload = (base: string) =>
    call('post', `${base}/signed-copy`).attach(
      'file',
      Buffer.from('%PDF-1.7 signed'),
      'unterschrieben.pdf',
    );

  it('keeps every printed version of a changed purchase readable', async () => {
    const { id, base } = await purchaseWithLoan('CONTRACT1', 2500.5);
    const first = await call('post', `${base}/versions`).expect(201);
    expect(versionsOf(first.body)).toEqual([1]);
    expect(first.body.details.loan_amount).toBe('2500.50');

    await call('patch', `/vehicle-purchases/${id}`)
      .send({ purchase_price: 9500 })
      .expect(200);
    const changed = await call('get', base).expect(200);
    expect(changed.body.up_to_date).toBe(false);

    const second = await call('post', `${base}/versions`).expect(201);
    expect(versionsOf(second.body)).toEqual([2, 1]);
    expect(second.body.up_to_date).toBe(true);

    for (const version of [1, 2]) {
      const pdf = await call('get', `${base}/versions/${version}/pdf`)
        .expect(200)
        .expect('Content-Type', /application\/pdf/);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  it('hides contract, versions and signed copy from another tenant', async () => {
    const { base } = await purchaseWithLoan('CONTRACT2', 1000);
    await call('post', `${base}/versions`).expect(201);
    await upload(base).expect(201);

    await call('get', base, other.authToken).expect(404);
    await call('get', `${base}/versions/1/pdf`, other.authToken).expect(404);
    await call('get', `${base}/signed-copy`, other.authToken).expect(404);
  });

  it('stores the signed copy before the car is received', async () => {
    const { base } = await purchaseWithLoan('CONTRACT3', 1000);
    await call('get', `${base}/signed-copy`).expect(404);

    const uploaded = await upload(base).expect(201);

    expect(uploaded.body.signed_copy.filename).toBe('unterschrieben.pdf');
    await call('get', `${base}/signed-copy`)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
  });

  it('shows the open loan and the signed copy on the payable of the car', async () => {
    const { id, base } = await purchaseWithLoan('CONTRACT4', 3000);
    await upload(base).expect(201);
    await call('post', `/vehicle-purchases/${id}/receive`).send({}).expect(201);

    const payable = await call(
      'get',
      `/vehicle-purchase-payables/${id}`,
    ).expect(200);

    expect(payable.body.open_loan).toMatchObject({
      recorded: false,
      bank: 'Testbank',
      amount: '3000.00',
      customer_share: '7000.00',
    });
    expect(payable.body.contract.filename).toBe('unterschrieben.pdf');
  });
});
