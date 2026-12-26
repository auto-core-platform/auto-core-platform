import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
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

const CODE = 'RECALL_BILLING_CONFIRMATION_REQUIRED';

describe('AUT-4590 recall work and the manufacturer as payer (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let token: string;
  let customerId: string;
  let importerId: string;
  let brandId: number;
  let seq = 0;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  async function setSplit(enabled: boolean) {
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { split_invoicing_enabled: enabled },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1001,
        invoice_prefix: 'RE-4590-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-4590-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-4590-',
        split_invoicing_enabled: enabled,
      },
    });
  }

  async function newOrder() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'Synthetic',
        model: 'Car',
        year: 2022,
        customer_id: customerId,
        make_brand_id: brandId,
      },
    });
    const order = await asAdmin(api().post('/api/workshop/orders'))
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    return { orderId: order.body.id as string, vehicleId: vehicle.id };
  }

  async function addRecallTask(orderId: string, vehicleId: string) {
    seq += 1;
    const notice = await prisma.vehicleNotice.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        type: 'RECALL',
        title: 'Synthetic brake recall',
        external_ref: `SYN-4590-${seq}`,
      },
    });
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/notice-tasks`),
    )
      .send({ notice_id: notice.id })
      .expect(201);
    return task.body as {
      id: string;
      cost_bearer: string;
      from_recall: boolean;
    };
  }

  async function addManualTask(orderId: string) {
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/tasks`),
    )
      .send({ title: 'Synthetic service' })
      .expect(201);
    return task.body as {
      id: string;
      cost_bearer: string;
      from_recall: boolean;
    };
  }

  /** One labor line, then the task is done so the order can be billed. */
  async function finishTask(orderId: string, taskId: string) {
    const task = `/api/workshop/orders/${orderId}/tasks/${taskId}`;
    await asAdmin(api().patch(`${task}/line-items`))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Labor',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    await asAdmin(api().patch(task)).send({ status: 'DONE' }).expect(200);
  }

  const createDraft = (orderId: string, body: object = {}) =>
    asAdmin(api().post('/api/invoices/drafts')).send({
      workshopOrderId: orderId,
      ...body,
    });

  const summary = (orderId: string) =>
    asAdmin(
      api().get(`/api/invoices/workshop-orders/${orderId}/cost-bearers`),
    ).expect(200);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut-4590');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    importerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          type: 'COMPANY',
          company_name: 'Synthetic Importer GmbH',
          first_name: 'Synthetic',
          last_name: 'Importer',
          email: `importer-${randomUUID()}@importer.example`,
          address_street: 'Importerweg 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          payment_terms_days: 30,
        },
      })
    ).id;
    const name = `AUT4590-${randomUUID()}`;
    brandId = (
      await prisma.brand.create({
        data: {
          tenant_id: tenantId,
          name,
          normalized_name: name.toLowerCase(),
          isVehicleMake: true,
          isPartManufacturer: false,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
  });

  it('split on: a recall task starts as warranty, is flagged without a payer and then billed to the payer of the brand', async () => {
    await setSplit(true);
    const { orderId, vehicleId } = await newOrder();
    const task = await addRecallTask(orderId, vehicleId);
    expect(task).toMatchObject({ cost_bearer: 'WARRANTY', from_recall: true });
    expect((await summary(orderId)).body.recall_tasks_without_payer).toEqual([
      task.id,
    ]);

    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({
        cost_bearer: 'WARRANTY',
        brand_id: brandId,
        payer_customer_id: importerId,
      })
      .expect(200);
    expect((await summary(orderId)).body.recall_tasks_without_payer).toEqual(
      [],
    );

    await finishTask(orderId, task.id);
    const draft = await createDraft(orderId).expect(201);
    expect(draft.body).toMatchObject({
      cost_bearer: 'WARRANTY',
      customer_id: importerId,
    });
  });

  it('split on: a running insurer warranty does not take recall work from the payer of the brand', async () => {
    await setSplit(true);
    const { orderId, vehicleId } = await newOrder();
    const insurer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'COMPANY',
        company_name: 'Synthetic Insurer AG',
        first_name: 'Synthetic',
        last_name: 'Insurer',
        email: `insurer-${randomUUID()}@insurer.example`,
      },
    });
    await prisma.vehicleParty.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        customer_id: insurer.id,
        role: 'WARRANTY_PROVIDER',
      },
    });
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({
        cost_bearer: 'WARRANTY',
        brand_id: brandId,
        payer_customer_id: importerId,
      })
      .expect(200);
    const task = await addRecallTask(orderId, vehicleId);

    const options = await asAdmin(
      api().get(`/api/invoices/workshop-orders/${orderId}/payer-options`),
    ).expect(200);
    expect(options.body.task_proposals).toContainEqual(
      expect.objectContaining({
        task_id: task.id,
        cost_bearer: 'WARRANTY',
        payer_customer_id: importerId,
        source: 'SETTING',
      }),
    );

    await finishTask(orderId, task.id);
    const draft = await createDraft(orderId).expect(201);
    expect(draft.body).toMatchObject({
      cost_bearer: 'WARRANTY',
      customer_id: importerId,
    });
  });

  it('split on: the payer can be changed to the customer and is billed without a confirmation', async () => {
    await setSplit(true);
    const { orderId, vehicleId } = await newOrder();
    const task = await addRecallTask(orderId, vehicleId);
    await asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${task.id}`),
    )
      .send({ costBearer: 'CUSTOMER' })
      .expect(200);
    await finishTask(orderId, task.id);

    const draft = await createDraft(orderId).expect(201);
    expect(draft.body).toMatchObject({
      cost_bearer: 'CUSTOMER',
      customer_id: customerId,
    });
  });

  it('split off: billing recall work needs a confirmation, asked once per order', async () => {
    await setSplit(false);
    const { orderId, vehicleId } = await newOrder();
    const task = await addRecallTask(orderId, vehicleId);
    expect(task).toMatchObject({ cost_bearer: 'CUSTOMER', from_recall: true });
    await finishTask(orderId, task.id);

    const refused = await createDraft(orderId).expect(409);
    expect(refused.body.code).toBe(CODE);
    expect(
      await prisma.invoice.count({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      }),
    ).toBe(0);

    const draft = await createDraft(orderId, {
      recallBillingConfirmed: true,
    }).expect(201);
    await asAdmin(api().delete(`/api/invoices/${draft.body.id}`)).expect(200);
    await createDraft(orderId).expect(201);
  });

  it('split off: the create-invoice route of the backlog asks for the same confirmation', async () => {
    await setSplit(false);
    const { orderId, vehicleId } = await newOrder();
    await finishTask(orderId, (await addRecallTask(orderId, vehicleId)).id);
    const route = `/api/workshop/orders/${orderId}/create-invoice`;

    const refused = await asAdmin(api().post(route)).expect(409);
    expect(refused.body.code).toBe(CODE);
    await asAdmin(api().post(route))
      .send({ recallBillingConfirmed: true })
      .expect(201);
  });

  it('split off: regenerating a draft that would newly bill recall work asks first', async () => {
    await setSplit(false);
    const { orderId, vehicleId } = await newOrder();
    await finishTask(orderId, (await addManualTask(orderId)).id);
    const draft = await createDraft(orderId).expect(201);
    await finishTask(orderId, (await addRecallTask(orderId, vehicleId)).id);
    const route = `/api/invoices/${draft.body.id}/regenerate`;

    const refused = await asAdmin(api().patch(route)).expect(409);
    expect(refused.body.code).toBe(CODE);
    const rebuilt = await asAdmin(api().patch(route))
      .send({ recallBillingConfirmed: true })
      .expect(200);
    expect(rebuilt.body.items).toHaveLength(2);
  });

  it('other work stays as before: customer pays and no confirmation', async () => {
    await setSplit(false);
    const { orderId } = await newOrder();
    const task = await addManualTask(orderId);
    expect(task).toMatchObject({ cost_bearer: 'CUSTOMER', from_recall: false });
    await finishTask(orderId, task.id);
    await createDraft(orderId).expect(201);

    await setSplit(true);
    const next = await newOrder();
    expect(await addManualTask(next.orderId)).toMatchObject({
      cost_bearer: 'CUSTOMER',
      from_recall: false,
    });
  });
});
