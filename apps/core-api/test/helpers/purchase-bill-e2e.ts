import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../../src/auth/auth.service.js';
import { PdfStorage } from '../../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from '../tenant-test-utils.js';
import { teardownTestApp } from '../test-lifecycle.js';
import { createE2eApp } from './e2e-suite.js';

/** An app with its own tenant and one supplier, for the supplier bill suites. */
export async function createPurchaseBillE2e(accountNumber: string) {
  process.env.INVOICE_PDF_BUCKET ||= 'test-invoice-pdf';
  const app: INestApplication = await createE2eApp((builder) =>
    builder.overrideProvider(PdfStorage).useValue({
      publishImmutableObject: () => Promise.resolve(),
    }),
  );
  const basePrisma = app.get<PrismaService>(PrismaService);
  const testTenant = await createTestTenant(basePrisma);
  const { tenantId } = testTenant;
  const prisma = createTenantAwarePrisma(basePrisma, tenantId);
  const token = createTestAuthToken(app.get(AuthService), testTenant);
  const vendor = await prisma.vendor.create({
    data: {
      tenant_id: tenantId,
      name: 'Teile Beispiel GmbH',
      email: 'teile@example.com',
      account_number: accountNumber,
    },
  });
  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);
  return {
    app,
    prisma,
    tenantId,
    vendorId: vendor.id,
    api,
    auth,
    receive: (orderId: string, itemId: string, quantity: number) =>
      auth(api().post(`/api/purchase-orders/${orderId}/receive`))
        .send({ items: [{ itemId, quantity }] })
        .expect(201),
    close: async () => {
      await cleanupTestTenantGraph(basePrisma, tenantId);
      await teardownTestApp(app, basePrisma);
    },
  };
}

export type PurchaseBillE2e = Awaited<ReturnType<typeof createPurchaseBillE2e>>;
