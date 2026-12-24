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

describe('Lines of an issued invoice are locked (AUT-4050, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let otherToken: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test, bearer = token) =>
    req.set('Authorization', `Bearer ${bearer}`);

  type Line = {
    id?: string;
    type: 'LABOR' | 'PART';
    itemNo: string;
    description: string;
    qty: number;
    unitPrice: number;
    costBearer?: string;
    customerSharePct?: number;
  };

  const labor = (itemNo: string, unitPrice: number): Line => ({
    type: 'LABOR',
    itemNo,
    description: `Work ${itemNo}`,
    qty: 1,
    unitPrice,
  });

  async function storedLines(taskId: string): Promise<Line[]> {
    const rows = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type as Line['type'],
      itemNo: row.item_no,
      description: row.description,
      qty: Number(row.quantity),
      unitPrice: Number(row.unit_price),
    }));
  }

  async function replaceLines(
    orderId: string,
    taskId: string,
    items: Line[],
    bearer = token,
  ) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
    });
    return asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
      bearer,
    ).send({ expectedLineItemsVersion: task.line_items_version, items });
  }

  const patchTask = (orderId: string, taskId: string, body: object) =>
    asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`),
    ).send(body);

  const issue = (invoiceId: string) =>
    asAdmin(api().patch(`/api/invoices/${invoiceId}/issue`));

  const orderStatus = async (orderId: string) =>
    (await prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } }))
      .status;

  /** Customer task (100) and warranty task (60), both done; drafts created, the customer one issued. */
  async function orderWithIssuedCustomerInvoice({ withPart = false } = {}) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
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
    const orderId = order.body.id as string;
    const taskIds: string[] = [];
    for (const [title, price, costBearer] of [
      ['Customer work', 100, undefined],
      ['Warranty work', 60, 'WARRANTY'],
    ] as const) {
      const task = await asAdmin(
        api().post(`/api/workshop/orders/${orderId}/tasks`),
      )
        .send({ title })
        .expect(201);
      const taskId = task.body.id as string;
      taskIds.push(taskId);
      expect(
        (await replaceLines(orderId, taskId, [labor(title, price)])).status,
      ).toBe(200);
      if (withPart && !costBearer) {
        // An already handed-out part, without the stock steps that lead there.
        await prisma.workshopTaskLineItem.create({
          data: {
            tenant_id: tenantId,
            workshop_task_id: taskId,
            type: 'PART',
            item_no: 'PART-1',
            description: 'Brake pads',
            quantity: 2,
            unit_price: 40,
            part_execution_status: 'CONSUMED',
          },
        });
      }
      await patchTask(orderId, taskId, {
        status: 'DONE',
        ...(costBearer ? { costBearer } : {}),
      }).expect(200);
    }
    const drafts = await asAdmin(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const invoiceOf = (bearer: string) =>
      (drafts.body.invoices as Array<{ id: string; cost_bearer: string }>).find(
        (invoice) => invoice.cost_bearer === bearer,
      )!.id;
    await issue(invoiceOf('CUSTOMER')).expect(200);
    return {
      orderId,
      customerTask: taskIds[0],
      warrantyTask: taskIds[1],
      warrantyDraft: invoiceOf('WARRANTY'),
    };
  }

  const expectRefused = (code: string) => (response: request.Response) => {
    expect(response.status).toBe(409);
    expect(response.body.code).toBe(code);
  };
  /** A line that is on an issued invoice stays as it is. */
  const expectBilled = expectRefused(
    'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED',
  );
  /** Nothing new joins an already invoiced cost bearer. */
  const expectBearerBilled = expectRefused('WORKSHOP_COST_BEARER_BILLED');

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut-4050');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = createTestAuthToken(auth, tenant);
    const other = await createTestTenant(basePrisma, 'aut-4050-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(auth, other);
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenantId)).id;
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1001,
        invoice_prefix: 'RE-4050-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-4050-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-4050-',
        split_invoicing_enabled: true,
      },
    });
    const importer = await prisma.customer.create({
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
    });
    await asAdmin(api().put('/api/finance/cost-bearer-payers'))
      .send({ cost_bearer: 'WARRANTY', payer_customer_id: importer.id })
      .expect(200);
  });

  afterAll(async () => {
    if (basePrisma) {
      for (const id of [tenantId, otherTenantId]) {
        if (id) await cleanupTestTenantGraph(basePrisma, id);
      }
    }
    if (app) await teardownTestApp(app);
  });

  it('refuses to change, delete or add lines of the invoiced cost bearer and keeps them unchanged', async () => {
    const { orderId, customerTask, warrantyTask } =
      await orderWithIssuedCustomerInvoice();
    const [billed] = await storedLines(customerTask);

    expectBilled(
      await replaceLines(orderId, customerTask, [{ ...billed, unitPrice: 1 }]),
    );
    expectBilled(await replaceLines(orderId, customerTask, []));
    expectBearerBilled(
      await replaceLines(orderId, customerTask, [billed, labor('NEW', 100)]),
    );
    // A customer line in the warranty task, and goodwill with a customer share, are customer work too.
    const [warranty] = await storedLines(warrantyTask);
    expectBearerBilled(
      await replaceLines(orderId, warrantyTask, [
        warranty,
        { ...labor('NEW-CUSTOMER', 10), costBearer: 'CUSTOMER' },
      ]),
    );
    expectBearerBilled(
      await replaceLines(orderId, warrantyTask, [
        warranty,
        {
          ...labor('NEW-GOODWILL', 10),
          costBearer: 'GOODWILL',
          customerSharePct: 50,
        },
      ]),
    );
    expectBilled(
      await patchTask(orderId, customerTask, { costBearer: 'WARRANTY' }),
    );
    expectBearerBilled(
      await patchTask(orderId, warrantyTask, { costBearer: 'CUSTOMER' }),
    );

    expect(await storedLines(customerTask)).toEqual([billed]);
    expect(await storedLines(warrantyTask)).toEqual([warranty]);
  });

  it('refuses to change or remove a billed part line', async () => {
    const { orderId, customerTask } = await orderWithIssuedCustomerInvoice({
      withPart: true,
    });
    const lines = await storedLines(customerTask);
    const change = (part: Partial<Line>) =>
      lines.map((line) => (line.type === 'PART' ? { ...line, ...part } : line));

    for (const items of [
      change({ qty: 1 }),
      change({ description: 'Other pads' }),
      lines.filter((line) => line.type !== 'PART'),
    ]) {
      expectBilled(await replaceLines(orderId, customerTask, items));
    }
    expect(await storedLines(customerTask)).toEqual(lines);
  });

  it('keeps the lines of the other cost bearer editable and invoices the order once every line is billed', async () => {
    const { orderId, customerTask, warrantyTask, warrantyDraft } =
      await orderWithIssuedCustomerInvoice();
    const [warranty] = await storedLines(warrantyTask);

    const changed = await replaceLines(orderId, warrantyTask, [
      { ...warranty, unitPrice: 75 },
      labor('WARRANTY-2', 25),
    ]);
    expect(changed.status).toBe(200);
    // Resubmitting the billed line as it is stays possible.
    const resent = await replaceLines(
      orderId,
      customerTask,
      await storedLines(customerTask),
    );
    expect(resent.status).toBe(200);

    await asAdmin(api().patch(`/api/invoices/${warrantyDraft}/regenerate`))
      .send()
      .expect(200);
    expect(await orderStatus(orderId)).toBe('COMPLETED');
    await issue(warrantyDraft).expect(200);
    expect(await orderStatus(orderId)).toBe('INVOICED');
    const items = await prisma.invoiceItem.findMany({
      where: { invoice: { workshop_order_id: orderId } },
    });
    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task: { workshop_order_id: orderId } },
    });
    expect(items.map((item) => item.workshop_task_line_item_id).sort()).toEqual(
      lines.map((line) => line.id).sort(),
    );
  });

  it('takes new lines again after Nachberechnen, without unlocking the billed ones', async () => {
    const { orderId, customerTask, warrantyDraft } =
      await orderWithIssuedCustomerInvoice();
    await issue(warrantyDraft).expect(200);
    await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
    const [billed] = await storedLines(customerTask);

    const added = await replaceLines(orderId, customerTask, [
      billed,
      labor('SUPPLEMENT', 20),
    ]);
    expect(added.status).toBe(200);
    expectBilled(
      await replaceLines(orderId, customerTask, [{ ...billed, unitPrice: 1 }]),
    );
  });

  it('does not set the order to invoiced while a line is on no invoice, until that line is removed', async () => {
    const { orderId, customerTask, warrantyDraft } =
      await orderWithIssuedCustomerInvoice();
    // A line saved before the lock existed: written directly, on no invoice.
    const stray = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: customerTask,
        type: 'LABOR',
        item_no: 'STRAY',
        description: 'Added after the invoice',
        quantity: 1,
        unit_price: 100,
      },
    });

    const refused = await issue(warrantyDraft);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('INVOICE_ORDER_HAS_UNBILLED_LINES');
    expect(await orderStatus(orderId)).toBe('COMPLETED');

    const [billed] = (await storedLines(customerTask)).filter(
      (line) => line.id !== stray.id,
    );
    expect((await replaceLines(orderId, customerTask, [billed])).status).toBe(
      200,
    );
    await issue(warrantyDraft).expect(200);
    expect(await orderStatus(orderId)).toBe('INVOICED');
  });

  it('answers another tenant with 404 and leaves the lines alone', async () => {
    const { orderId, customerTask } = await orderWithIssuedCustomerInvoice();
    const before = await storedLines(customerTask);

    const response = await replaceLines(orderId, customerTask, [], otherToken);

    expect(response.status).toBe(404);
    expect(await storedLines(customerTask)).toEqual(before);
  });
});
