/**
 * AUT-3266: a posted purchase bill without a document takes one exactly once, with person and time in the
 * history, and the list filters "without document". Real database; only the object store is replaced.
 */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

const PDF = Buffer.from('%PDF-1.4 supplier bill');

describe('PurchaseInvoice late document (e2e, AUT-3266)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let bearer: string;
  let otherBearer: string;
  let techBearer: string;
  let billId: string;

  beforeAll(async () => {
    process.env.INVOICE_PDF_BUCKET ??= 'archive.test';
    const storage = {
      publishImmutableObject: jest.fn(() => Promise.resolve({})),
      getPdfStream: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PdfStorage)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenant = await createTestTenant(base);
    other = await createTestTenant(base);
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    bearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    otherBearer = `Bearer ${createTestAuthToken(auth, other)}`;
    techBearer = await createMemberBearer(base, auth, tenant, 'TECH');

    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Late Document Vendor',
        email: `late-${tenant.tenantId}@example.com`,
        account_number: 'LATE1',
      },
    });
    const bill = await prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenant.tenantId,
        vendor_id: vendor.id,
        vendor_invoice_number: 'RE-3266',
        status: 'POSTED',
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: 12,
      },
    });
    billId = bill.id;
  }, 180_000);

  afterAll(async () => {
    await prisma.purchaseInvoice.deleteMany();
    await prisma.vendor.deleteMany();
    await cleanupTestTenantGraph(base, tenant.tenantId);
    await cleanupTestTenantGraph(base, other.tenantId);
    await teardownTestApp(app, base);
  });

  const upload = (authorization: string) =>
    request(app.getHttpServer())
      .post(`/purchase-invoices/${billId}/document`)
      .set('Authorization', authorization)
      .attach('file', PDF, 'beleg.pdf');

  const missing = async () => {
    const response = await request(app.getHttpServer())
      .get('/purchase-invoices?document=missing')
      .set('Authorization', bearer)
      .expect(200);
    return (response.body as { data: { id: string }[] }).data.map(
      (row) => row.id,
    );
  };

  it('WHEN a technician or another tenant uploads THEN 403 and 404', async () => {
    await upload(techBearer).expect(403);
    await upload(otherBearer).expect(404);
  });

  it('WHEN the document is handed in after posting THEN it is taken once, with person and time', async () => {
    await expect(missing()).resolves.toEqual([billId]);

    await upload(bearer).expect(200);
    const second = await upload(bearer).expect(409);
    expect(second.body).toMatchObject({ code: 'PURCHASE_DOCUMENT_LOCKED' });

    await expect(missing()).resolves.toEqual([]);
    const detail = await request(app.getHttpServer())
      .get(`/purchase-invoices/${billId}`)
      .set('Authorization', bearer)
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'POSTED',
      document: { filename: 'beleg.pdf', addedAfterPosting: true },
    });
    const history = await prisma.auditLog.findMany({
      where: {
        entity_id: billId,
        source: 'purchase-invoice-document-late-upload',
      },
    });
    expect(history).toHaveLength(1);
    expect(history[0].actor_user_id).toEqual(expect.any(String));
    expect(history[0].occurred_at).toEqual(expect.any(Date));
  });

  it('rejects an unknown document filter with 400', async () => {
    await request(app.getHttpServer())
      .get('/purchase-invoices?document=all')
      .set('Authorization', bearer)
      .expect(400);
  });
});
