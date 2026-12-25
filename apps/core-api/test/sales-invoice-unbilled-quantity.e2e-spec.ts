import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import { runInTestSession, teardownTestSuite } from './helpers/role-session.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Issuing less than the sales order (AUT-4437, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let itemId: string;
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (method: 'post' | 'put' | 'patch', path: string) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'aut4437');
    token = createTestAuthToken(app.get(AuthService), tenant);
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
    const binId = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      siteId,
      'W-01',
    );
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId,
      skuPrefix: 'AUT4437',
    });
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it('refuses without a number, then issues and audits the confirmed drop', async () => {
    const part = { description: 'Brake pad', unit_price: 10, tax_rate: 20 };
    const order = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [{ ...part, catalog_item_id: itemId, quantity: 3 }],
      })
      .expect(201);
    const draft = await http(
      'post',
      `/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    await http('patch', `/sales/invoices/${draft.body.id}`)
      .send({
        customerId,
        items: [
          {
            catalogItemId: itemId,
            description: 'Brake pad',
            quantity: 1,
            unitPrice: 10,
            taxRate: 20,
          },
        ],
      })
      .expect(200);

    const refused = await http(
      'put',
      `/sales/invoices/${draft.body.id}/finalize`,
    ).expect(409);
    expect(refused.body).toMatchObject({
      code: 'SALES_ORDER_QUANTITY_UNBILLED',
      unbilledLines: [{ ordered: '3', billed: '1', missing: '2' }],
    });
    expect(
      await tenantPrisma().invoice.findFirstOrThrow({
        where: { id: draft.body.id },
      }),
    ).toMatchObject({ status: 'DRAFT', invoice_number: null });

    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send({ dropUnbilledQuantity: true })
      .expect(200);

    expect(
      await tenantPrisma().salesOrder.findFirstOrThrow({
        where: { id: order.body.id },
      }),
    ).toMatchObject({ status: 'INVOICED' });
    const audit = await tenantPrisma().auditLog.findFirstOrThrow({
      where: {
        entity_type: 'SalesOrder',
        entity_id: order.body.id,
        source: 'sales_order_unbilled_dropped',
      },
    });
    expect(audit.after).toMatchObject({
      invoice_id: draft.body.id,
      dropped_quantities: [{ missing: '2' }],
    });
  });
});
