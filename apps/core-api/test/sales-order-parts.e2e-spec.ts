import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole, TransactionType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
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

describe('Part search of a sales order at its own site (AUT-3362, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let tenant: TestTenantResult;
  let token: string;
  let mainSiteId: string;
  let branchSiteId: string;
  let mainBin: string;
  let branchBin: string;
  let itemId: string;
  let sku: string;
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (method: 'post' | 'put' | 'get', path: string, bearer = token) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);
  const onHand = async (locationId: string) =>
    Number(
      (
        await tenantPrisma().inventoryStock.findFirstOrThrow({
          where: { catalog_item_id: itemId, location_id: locationId },
        })
      ).quantity_on_hand,
    );
  const line = () => ({
    catalog_item_id: itemId,
    description: 'Pick part',
    quantity: 2,
    unit_price: 10,
    tax_rate: 20,
  });

  /** An order of the main site, created while it is active; the branch is active afterwards. */
  async function createMainOrder(): Promise<string> {
    await activateTestSite(prisma, tenant, mainSiteId);
    const res = await http('post', '/sales-orders')
      .send({ customer_id: customerId, items: [line()] })
      .expect(201);
    await activateTestSite(prisma, tenant, branchSiteId);
    return res.body.id as string;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    tenant = await createTestTenant(prisma, 'aut3362');
    token = createTestAuthToken(app.get(AuthService), tenant);
    mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;

    const main = await tenantPrisma().site.findFirstOrThrow({
      where: { id: mainSiteId },
    });
    const branch = await tenantPrisma().site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'GRZ',
        name: 'Graz',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    branchSiteId = branch.id;
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await tenantPrisma().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: branchSiteId,
        is_active: true,
      },
    });

    mainBin = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      mainSiteId,
      'W-01',
    );
    branchBin = await createPickBin(
      tenantPrisma(),
      tenant.tenantId,
      branchSiteId,
      'G-01',
    );
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession: (fn) => runInTestSession(tenant, mainSiteId, fn),
      binId: mainBin,
      skuPrefix: 'AUT3362',
    });
    await activateTestSite(prisma, tenant, branchSiteId);
    await runInTestSession(tenant, branchSiteId, () =>
      ledger.recordTransactions([
        {
          itemId,
          locationId: branchBin,
          quantity: 14,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: `AUT3362-GRZ-${itemId}`,
          costBasis: 4.5,
        },
      ]),
    );
    sku = (
      await tenantPrisma().catalogItem.findFirstOrThrow({
        where: { id: itemId },
      })
    ).sku;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it("shows the order site's stock and bin and books the invoice from there", async () => {
    const orderId = await createMainOrder();

    const atActive = await http('get', `/inventory?search=${sku}`).expect(200);
    expect(atActive.body.data[0]).toMatchObject({
      quantity_available: 14,
      warehouse_location: 'G-01 — G-01',
    });
    const atOrder = await http(
      'get',
      `/sales-orders/${orderId}/parts?search=${sku}`,
    ).expect(200);
    expect(atOrder.body.data).toHaveLength(1);
    expect(atOrder.body.data[0]).toMatchObject({
      id: itemId,
      quantity_available: 5,
      warehouse_location: 'W-01 — W-01',
    });

    const draft = await http(
      'post',
      `/sales-orders/${orderId}/create-invoice`,
    ).expect(201);
    // Issued with the branch still active, as a clerk there would do it.
    const issued = await http(
      'put',
      `/sales/invoices/${draft.body.id}/finalize`,
    ).expect(200);

    expect(await onHand(mainBin)).toBe(3);
    expect(await onHand(branchBin)).toBe(14);
    const ledgerRows = await tenantPrisma().inventoryTransaction.findMany({
      where: {
        item_id: itemId,
        type: TransactionType.SALE_ISSUE,
        reference_id: issued.body.invoice_number as string,
      },
    });
    expect(
      ledgerRows.map((row) => ({
        site_id: row.site_id,
        location_id: row.location_id,
        quantity: Number(row.quantity),
      })),
    ).toEqual([{ site_id: mainSiteId, location_id: mainBin, quantity: -2 }]);
  });

  it('names the last successor of a superseded chain with stock and price, and survives a loop (AUT-3369)', async () => {
    const orderId = await createMainOrder();
    const create = (suffix: string, retail: number) =>
      tenantPrisma().catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `AUT3369-${suffix}`,
          name: `Chain ${suffix}`,
          retail_price: retail,
          revenue_group_id: revenueGroupId,
        },
      });
    const { revenue_group_id: revenueGroupId } =
      await tenantPrisma().catalogItem.findFirstOrThrow({
        where: { id: itemId },
      });
    const oldest = await create('OLD', 10);
    const middle = await create('MID', 11);
    const newest = await create('NEW', 12);
    const link = (id: string, successor: string) =>
      tenantPrisma().catalogItem.update({
        where: { id },
        data: { superseded_by_id: successor },
      });
    await link(oldest.id, middle.id);
    await link(middle.id, newest.id);
    const search = () =>
      http('get', `/sales-orders/${orderId}/parts?search=AUT3369-OLD`).expect(
        200,
      );

    const chain = await search();
    expect(chain.body.data[0].successor_item).toMatchObject({
      id: newest.id,
      price: 12,
      quantity_available: 0,
    });

    await link(newest.id, oldest.id);
    const loop = await search();
    expect(loop.body.data[0].id).toBe(oldest.id);
    expect(loop.body.data[0]).not.toHaveProperty('successor_item');
  });

  it('returns an empty list when nothing matches', async () => {
    const orderId = await createMainOrder();

    const res = await http(
      'get',
      `/sales-orders/${orderId}/parts?search=no-such-part`,
    ).expect(200);

    expect(res.body.data).toEqual([]);
  });

  it('answers 404 for a member without access to the order site', async () => {
    const orderId = await createMainOrder();
    const branchOnly = await createRoleBearer(
      app,
      prisma,
      tenant,
      branchSiteId,
      TenantMemberRole.SALES,
    );

    await http('get', `/sales-orders/${orderId}/parts`, branchOnly).expect(404);
  });

  it('answers 404 for an order of another tenant', async () => {
    const orderId = await createMainOrder();
    const other = await createTestTenant(prisma, 'aut3362b');
    const otherSiteId = await resolveTestMainSiteId(prisma, other.tenantId);
    await activateTestSite(prisma, other, otherSiteId);

    await http(
      'get',
      `/sales-orders/${orderId}/parts`,
      createTestAuthToken(app.get(AuthService), other),
    ).expect(404);
  });

  it.each([TenantMemberRole.ACCOUNTING, TenantMemberRole.TECH])(
    'answers 403 for %s',
    async (role) => {
      const orderId = await createMainOrder();
      const bearer = await createRoleBearer(
        app,
        prisma,
        tenant,
        mainSiteId,
        role,
      );

      await http('get', `/sales-orders/${orderId}/parts`, bearer).expect(403);
    },
  );
});
