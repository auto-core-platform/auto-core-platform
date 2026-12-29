import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopPdfService } from '../src/workshop/workshop-pdf.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

type Line = {
  id: string;
  description: string;
  unitPrice: number;
  qty: number;
};
type Task = { id: string; title: string; lineItems: Line[] };
type PdfLoad = {
  prepareOrderForPdfRender(order: {
    tasks: { title: string; line_items: { description: string }[] }[];
  }): Promise<unknown>;
};

describe('Workshop tasks and lines: rename, copy, order (e2e, AUT-4061)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let foreignTenantId: string;
  let foreignToken: string;
  let techToken: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    const auth = app.get(AuthService);

    const foreign = await createTestTenant(basePrisma, 'aut-4061-foreign');
    foreignTenantId = foreign.tenantId;
    foreignToken = auth.createTestToken({
      sub: foreign.firebaseUid,
      email: foreign.email,
      tenantId: foreignTenantId,
      role: 'ADMIN',
    });

    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const uid = `aut4061-tech-${tenantId}`;
    const user = await prisma.user.create({
      data: {
        firebaseUid: uid,
        email: `tech-${tenantId}@test.local`,
        active_tenant_id: tenantId,
        active_site_id: siteId,
      },
    });
    const role: TenantMemberRole = 'TECH';
    await seedTestTenantMember(basePrisma, { tenantId, userId: user.id, role });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    techToken = auth.createTestToken({
      sub: uid,
      email: user.email,
      tenantId,
      role,
    });
  });

  afterAll(async () => {
    // The shared suite cleanup does not know estimates.
    await prisma?.workshopEstimateVersion.deleteMany({});
    await prisma?.workshopEstimate.deleteMany({});
    if (basePrisma && foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const as = (req: request.Test, token = authToken) =>
    req.set('Authorization', `Bearer ${token}`);

  async function addTask(orderId: string, title: string, lines: string[]) {
    const task = await as(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title })
      .expect(201);
    const taskId = task.body.id as string;
    await as(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: 0,
        items: lines.map((description, index) => ({
          type: 'LABOR',
          itemNo: `LAB-${description}`,
          description,
          qty: index + 1,
          unitPrice: 10 * (index + 1),
        })),
      })
      .expect(200);
    return taskId;
  }

  /** Two tasks: "Bremsen" with two lines, "Ölservice" with one. */
  async function createOrder() {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await as(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    const brakes = await addTask(orderId, 'Bremsen', ['Beläge', 'Scheiben']);
    const oil = await addTask(orderId, 'Ölservice', ['Motoröl']);
    return { orderId, brakes, oil };
  }

  async function readTasks(orderId: string): Promise<Task[]> {
    const res = await as(api().get(`/api/workshop/orders/${orderId}`)).expect(
      200,
    );
    return res.body.tasks as Task[];
  }

  const shape = (tasks: Task[]) =>
    tasks.map((task) => [
      task.title,
      task.lineItems.map((line) => line.description),
    ]);

  async function finishAndDraft(orderId: string) {
    for (const task of await readTasks(orderId)) {
      await as(api().patch(`/api/workshop/orders/${orderId}/tasks/${task.id}`))
        .send({ status: 'DONE' })
        .expect(200);
    }
    const draft = await as(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    return draft.body.id as string;
  }

  const invoiceLines = async (invoiceId: string) =>
    (
      await prisma.invoiceItem.findMany({
        where: { invoice_id: invoiceId },
        orderBy: { position: 'asc' },
      })
    ).map((item) => item.description);

  const taskUrl = (orderId: string, taskId: string) =>
    `/api/workshop/orders/${orderId}/tasks/${taskId}`;

  it('the new order of tasks and lines is the order of the order page, the estimate and the worksheet', async () => {
    const { orderId, brakes, oil } = await createOrder();
    const [first] = await readTasks(orderId);

    await as(api().patch(`/api/workshop/orders/${orderId}/task-order`))
      .send({ taskIds: [oil, brakes] })
      .expect(200);
    await as(api().patch(`${taskUrl(orderId, brakes)}/line-order`))
      .send({ lineIds: first.lineItems.map((line) => line.id).reverse() })
      .expect(200);

    const expected = [
      ['Ölservice', ['Motoröl']],
      ['Bremsen', ['Scheiben', 'Beläge']],
    ];
    expect(shape(await readTasks(orderId))).toEqual(expected);

    // The worksheet prints the tasks as this load returns them.
    const worksheet = jest.spyOn(
      app.get<PdfLoad>(WorkshopPdfService),
      'prepareOrderForPdfRender',
    );
    await as(api().post(`/api/workshop/orders/${orderId}/pdf`));
    expect(
      worksheet.mock.calls[0][0].tasks.map((task) => [
        task.title,
        task.line_items.map((line) => line.description),
      ]),
    ).toEqual(expected);
    worksheet.mockRestore();

    const created = await as(
      api().post(`/api/workshop/orders/${orderId}/estimates`),
    )
      .send({})
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    const estimate = await as(
      api().get(`/api/workshop/estimates/${versionId}`),
    ).expect(200);
    const printed = JSON.stringify(estimate.body);
    expect(printed.indexOf('Motoröl')).toBeGreaterThan(-1);
    expect(printed.indexOf('Motoröl')).toBeLessThan(
      printed.indexOf('Scheiben'),
    );
    expect(printed.indexOf('Scheiben')).toBeLessThan(printed.indexOf('Beläge'));
  });

  it('a draft created after sorting bills the lines in the new order', async () => {
    const { orderId, brakes, oil } = await createOrder();
    const [first] = await readTasks(orderId);
    await as(api().patch(`/api/workshop/orders/${orderId}/task-order`))
      .send({ taskIds: [oil, brakes] })
      .expect(200);
    await as(api().patch(`${taskUrl(orderId, brakes)}/line-order`))
      .send({ lineIds: first.lineItems.map((line) => line.id).reverse() })
      .expect(200);

    const invoiceId = await finishAndDraft(orderId);

    expect(await invoiceLines(invoiceId)).toEqual([
      'Motoröl',
      'Scheiben',
      'Beläge',
    ]);
  });

  it('a draft that already exists takes the new order', async () => {
    const { orderId, brakes, oil } = await createOrder();
    const invoiceId = await finishAndDraft(orderId);
    expect(await invoiceLines(invoiceId)).toEqual([
      'Beläge',
      'Scheiben',
      'Motoröl',
    ]);

    await as(api().patch(`/api/workshop/orders/${orderId}/task-order`))
      .send({ taskIds: [oil, brakes] })
      .expect(200);

    expect(await invoiceLines(invoiceId)).toEqual([
      'Motoröl',
      'Beläge',
      'Scheiben',
    ]);
  });

  async function exchangePart(name: string) {
    const article = await as(api().post('/api/inventory'))
      .send({
        sku: `ALT-${name}-${Date.now()}`,
        name,
        cost_price: 200,
        retail_price: 500,
        is_exchange_part: true,
        core_charge_net: 50,
      })
      .expect(201);
    // Free stock, so that a new part line reserves it.
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: `LOC-${Date.now()}`,
        name: 'Lager',
        type: 'bin',
        site_id: siteId,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: article.body.id as string,
        site_id: siteId,
        location_id: location.id,
        quantity_on_hand: 10,
      },
    });
    return {
      type: 'PART',
      itemNo: article.body.sku as string,
      description: name,
      qty: 1,
      unitPrice: 450,
      catalogItemId: article.body.id as string,
    };
  }

  it('copies an exchange part with its own core line and reservation', async () => {
    const { orderId, brakes } = await createOrder();
    const part = await exchangePart('Starter');
    const [task] = await readTasks(orderId);
    await as(api().patch(`${taskUrl(orderId, brakes)}/line-items`))
      .send({
        expectedLineItemsVersion: 1,
        items: [
          part,
          ...task.lineItems.map((line) => ({
            id: line.id,
            type: 'LABOR',
            itemNo: `LAB-${line.description}`,
            description: line.description,
            qty: line.qty,
            unitPrice: line.unitPrice,
          })),
        ],
      })
      .expect(200);
    const rows = () =>
      prisma.workshopTaskLineItem.findMany({
        where: { tenant_id: tenantId, workshop_task_id: brakes },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
    const source = (await rows()).find((line) => line.type === 'PART')!;

    await as(
      api().post(`${taskUrl(orderId, brakes)}/line-items/${source.id}/copy`),
    ).expect(200);

    const after = await rows();
    const [first, core, copy, copyCore] = after.slice(
      after.findIndex((line) => line.id === source.id),
    );
    expect(first.id).toBe(source.id);
    expect(core.linked_line_id).toBe(source.id);
    expect(copy.description).toBe('Starter');
    expect(copyCore.linked_line_id).toBe(copy.id);
    expect(
      await prisma.partsReservation.count({
        where: { tenant_id: tenantId, workshop_task_line_item_id: copy.id },
      }),
    ).toBe(1);
  });

  it('a move inside a package keeps the package together on an existing draft', async () => {
    const { orderId } = await createOrder();
    const packaged = await addTask(orderId, 'Paket', ['P1', 'P2', 'Frei']);
    await prisma.workshopTaskLineItem.updateMany({
      where: {
        tenant_id: tenantId,
        workshop_task_id: packaged,
        description: { in: ['P1', 'P2'] },
      },
      data: { package_group_id: randomUUID() },
    });
    const invoiceId = await finishAndDraft(orderId);
    const task = (await readTasks(orderId)).find((t) => t.id === packaged)!;
    const [p1, p2, loose] = task.lineItems.map((line) => line.id);

    await as(api().patch(`${taskUrl(orderId, packaged)}/line-order`))
      .send({ lineIds: [p1, loose, p2] })
      .expect(200);

    expect((await invoiceLines(invoiceId)).slice(-3)).toEqual([
      'P1',
      'P2',
      'Frei',
    ]);
  });

  it('renames a task and a line; an empty title is refused', async () => {
    const { orderId, brakes } = await createOrder();
    const [task] = await readTasks(orderId);

    await as(api().patch(taskUrl(orderId, brakes)))
      .send({ title: 'Bremsen vorne' })
      .expect(200);
    await as(api().patch(taskUrl(orderId, brakes)))
      .send({ title: '' })
      .expect(400);
    await as(api().patch(`${taskUrl(orderId, brakes)}/line-items`))
      .send({
        expectedLineItemsVersion: 1,
        items: task.lineItems.map((line) => ({
          id: line.id,
          type: 'LABOR',
          itemNo: `LAB-${line.description}`,
          description:
            line.description === 'Beläge' ? 'Bremsbeläge' : line.description,
          qty: line.qty,
          unitPrice: line.unitPrice,
        })),
      })
      .expect(200);

    expect(shape(await readTasks(orderId))[0]).toEqual([
      'Bremsen vorne',
      ['Bremsbeläge', 'Scheiben'],
    ]);
  });

  it('copies a line right after its source with the same price and quantity', async () => {
    const { orderId, brakes } = await createOrder();
    const [task] = await readTasks(orderId);
    const source = task.lineItems[0];

    await as(
      api().post(`${taskUrl(orderId, brakes)}/line-items/${source.id}/copy`),
    ).expect(200);

    const [after] = await readTasks(orderId);
    expect(after.lineItems.map((line) => line.description)).toEqual([
      'Beläge',
      'Beläge',
      'Scheiben',
    ]);
    expect(after.lineItems[1]).toMatchObject({
      qty: source.qty,
      unitPrice: source.unitPrice,
    });
    expect(after.lineItems[1].id).not.toBe(source.id);
  });

  it('refuses a list that no longer matches the order', async () => {
    const { orderId, brakes } = await createOrder();

    const res = await as(
      api().patch(`/api/workshop/orders/${orderId}/task-order`),
    )
      .send({ taskIds: [brakes] })
      .expect(409);

    expect(res.body.code).toBe('WORKSHOP_SORT_STALE');
  });

  it('refuses a technician with 403 and another tenant with 404', async () => {
    const { orderId, brakes, oil } = await createOrder();
    const [task] = await readTasks(orderId);
    const lineId = task.lineItems[0].id;
    // Thunks: supertest starts a request when it is awaited.
    const calls = (token: string) => [
      () =>
        as(
          api().patch(`/api/workshop/orders/${orderId}/task-order`),
          token,
        ).send({
          taskIds: [oil, brakes],
        }),
      () =>
        as(api().patch(`${taskUrl(orderId, brakes)}/line-order`), token).send({
          lineIds: task.lineItems.map((line) => line.id),
        }),
      () =>
        as(
          api().post(`${taskUrl(orderId, brakes)}/line-items/${lineId}/copy`),
          token,
        ),
    ];

    for (const call of calls(techToken)) await call().expect(403);
    for (const call of calls(foreignToken)) await call().expect(404);
    expect(shape(await readTasks(orderId))).toEqual([
      ['Bremsen', ['Beläge', 'Scheiben']],
      ['Ölservice', ['Motoröl']],
    ]);
  });
});

describe('A German draft keeps the Altteil VAT line at its part (e2e, AUT-4061)', () => {
  let suite: AccountingInvoiceSuite;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut4061-de', 'DE');
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const send = (method: 'get' | 'post' | 'patch', url: string) =>
    request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${suite.authToken}`);

  it('moves the VAT line and the core charge line order together with the part', async () => {
    const article = await send('post', '/api/inventory')
      .send({
        sku: `ALT-DE-${Date.now()}`,
        name: 'Starter im Tausch',
        cost_price: 200,
        retail_price: 500,
        is_exchange_part: true,
        core_charge_net: 50,
      })
      .expect(201);
    const order = await send('post', '/api/workshop/orders')
      .send({
        customerId: suite.customerId,
        vehicleId: suite.vehicleId,
        odometer: 1000,
        fuelLevel: 40,
      })
      .expect(201);
    const orderUrl = `/api/workshop/orders/${order.body.id}`;
    const task = await send('post', `${orderUrl}/tasks`)
      .send({ title: 'Anlasser' })
      .expect(201);
    const taskUrl = `${orderUrl}/tasks/${task.body.id}`;
    await send('patch', `${taskUrl}/line-items`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: article.body.sku,
            description: 'Starter',
            qty: 1,
            unitPrice: 450,
            catalogItemId: article.body.id,
          },
          {
            type: 'LABOR',
            itemNo: 'LAB-B',
            description: 'Einbau',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    await suite.tenantPrisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: task.body.id, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await send('patch', taskUrl).send({ status: 'DONE' }).expect(200);
    const draft = await send('post', '/api/invoices/drafts')
      .send({ workshopOrderId: order.body.id })
      .expect(201);
    const items = async () =>
      suite.tenantPrisma.invoiceItem.findMany({
        where: { invoice_id: draft.body.id },
        orderBy: { position: 'asc' },
      });
    const current = await send('get', orderUrl).expect(200);
    const lines: Array<{ id: string; description: string }> =
      current.body.tasks[0].lineItems;
    const labor = lines.find((line) => line.description === 'Einbau')!;

    await send('patch', `${taskUrl}/line-order`)
      .send({
        lineIds: [
          labor.id,
          ...lines.filter((line) => line !== labor).map((line) => line.id),
        ],
      })
      .expect(200);

    const after = await items();
    expect(after[0].description).toBe('Einbau');
    const part = after.findIndex((item) => item.description === 'Starter');
    expect(after[part + 1]).toMatchObject({
      line_kind: 'ALTTEIL_VAT',
      linked_line_id: after[part].id,
    });
  });
});
