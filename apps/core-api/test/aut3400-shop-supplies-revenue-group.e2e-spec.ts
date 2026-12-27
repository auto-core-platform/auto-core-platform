import { INestApplication } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { workshopOrderRequests } from './workshop-order-test-utils.js';

describe('Shop supplies revenue group (AUT-3400, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let customerId: string;
  let entityId: string;
  const writerFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  const { api, asAdmin, orderWithTask, patchLines, completeTask, createDraft } =
    workshopOrderRequests(() => ({
      app,
      prisma,
      tenantId,
      token,
      customerId,
    }));

  const saveGroup = (shopSuppliesRevenueGroup: string | null) =>
    asAdmin(api().patch(`/api/legal-entities/${entityId}`)).send({
      shopSuppliesEnabled: true,
      shopSuppliesPercent: 3,
      shopSuppliesRevenueGroup,
    });

  const storedGroup = async () =>
    (await prisma.legalEntity.findFirstOrThrow({ where: { id: entityId } }))
      .shop_supplies_revenue_group;

  const createGroup = (
    owner: string,
    name: string,
    extra: { is_active?: boolean } = {},
  ) =>
    createTenantAwarePrisma(basePrisma, owner).revenueGroup.create({
      data: {
        tenant_id: owner,
        name,
        tax_rate: 20,
        account_number: '4200',
        ...extra,
      },
    });

  /** Issues the invoice of an order with 200 € labor and returns the surcharge line. */
  async function issuedSurchargeLine() {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [
      {
        type: 'LABOR',
        itemNo: 'LAB',
        description: 'Labor',
        qty: 1,
        unitPrice: 200,
      },
    ]).expect(200);
    await completeTask(orderId, taskId);
    const draft = await createDraft(orderId).expect(201);
    await asAdmin(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(
      200,
    );
    return prisma.invoiceItem.findFirstOrThrow({
      where: { invoice_id: draft.body.id, is_shop_supplies: true },
    });
  }

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut-3400');
    tenantId = tenant.tenantId;
    otherTenantId = (await createTestTenant(basePrisma, 'aut-3400-other'))
      .tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    const { entity, profile } = await seedReadySellerAndAccountingProfile(
      basePrisma,
      tenantId,
    );
    entityId = entity.id;
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    const group = await createGroup(tenantId, 'Kleinmaterial');
    await createGroup(tenantId, 'Alt', { is_active: false });
    await createGroup(otherTenantId, 'Fremdgruppe');
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as object[]),
          {
            sourceCategoryKey: `revenue_group:${group.id}`,
            sourceCategoryLabel: group.name,
            taxMode: 'STANDARD',
            taxRate: '20.00',
            revenueAccount: '4200',
            taxTreatment: 'automatic',
          },
        ] as never,
      },
    });
  });

  afterAll(async () => {
    if (basePrisma) {
      if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
      if (otherTenantId)
        await cleanupTestTenantGraph(basePrisma, otherTenantId);
    }
    if (app) await teardownTestApp(app);
    if (writerFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = writerFlag;
    }
  });

  async function expectRejected(name: string) {
    const before = await storedGroup();

    const res = await saveGroup(name).expect(400);

    expect(res.body.code).toBe('SHOP_SUPPLIES_REVENUE_GROUP_INVALID');
    expect(await storedGroup()).toBe(before);
  }

  it('WHEN an unknown group is saved THEN 400 and nothing changes', async () => {
    await expectRejected('Kleinmatrial');
  });

  it('WHEN an inactive group is saved THEN 400 and nothing changes', async () => {
    await expectRejected('Alt');
  });

  it("WHEN another tenant's group is saved THEN 400 and nothing changes", async () => {
    await expectRejected('Fremdgruppe');
  });

  it('WHEN an active group is chosen and a workshop invoice is issued THEN the snapshot books its account', async () => {
    await saveGroup('Kleinmaterial').expect(200);

    const line = await issuedSurchargeLine();

    expect(line.accounting_snapshot).toMatchObject({
      sourceCategoryLabel: 'Kleinmaterial',
      revenueAccount: '4200',
    });
  });

  it('WHEN no group is chosen and no ancillary default is set THEN the surcharge books as labor', async () => {
    await saveGroup(null).expect(200);

    const line = await issuedSurchargeLine();

    expect(line.accounting_snapshot).toMatchObject({
      sourceCategoryKey: 'labor',
    });
  });
});
