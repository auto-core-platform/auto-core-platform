import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Workshop Invoicing (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let vehicleId: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  beforeEach(async () => {
    vehicleId = await createWorkshopVehicle(prisma, customerId);
  });

  it('deletes a task, removes its line items, and recalculates the order status', async () => {
    const api = request(app.getHttpServer());

    const orderRes = await api
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 90000,
        fuelLevel: 55,
        notes: 'Service inspection',
      })
      .expect(201);

    const orderId = orderRes.body.id;

    const taskRes = await api
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Inspection task' })
      .expect(201);

    const taskId = taskRes.body.id;

    await api
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-INSPECT',
            description: 'Inspection labor',
            qty: 1,
            unitPrice: 65,
          },
        ],
      })
      .expect(200);

    const deleteRes = await api
      .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(deleteRes.body.id).toBe(orderId);
    expect(deleteRes.body.status).toBe('INTAKE');
    expect(deleteRes.body.tasks).toHaveLength(0);

    const persistedTask = await prisma.workshopTask.findFirst({
      where: { id: taskId },
    });
    expect(persistedTask).toBeNull();

    const persistedLineItems = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
    });
    expect(persistedLineItems).toHaveLength(0);
  });

  async function createCompletedOrderWithDraft(odometer: number) {
    const api = request(app.getHttpServer());
    const auth = `Bearer ${authToken}`;
    const orderRes = await api
      .post('/api/workshop/orders')
      .set('Authorization', auth)
      .send({ customerId, vehicleId, odometer, fuelLevel: 50 })
      .expect(201);
    const orderId: string = orderRes.body.id;
    const taskRes = await api
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', auth)
      .send({ title: 'Billed task' })
      .expect(201);
    const taskId: string = taskRes.body.id;
    await api
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set('Authorization', auth)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-BILLED',
            description: 'Billed labor',
            qty: 1,
            unitPrice: 25,
          },
        ],
      })
      .expect(200);
    await api
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', auth)
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await api
      .post('/api/invoices/drafts')
      .set('Authorization', auth)
      .send({ workshopOrderId: orderId })
      .expect(201);
    return { api, auth, orderId, taskId, invoiceId: draft.body.id as string };
  }

  it('refuses to issue a draft after a task was added, and issues once it is deleted', async () => {
    const { api, auth, orderId, invoiceId } =
      await createCompletedOrderWithDraft(91000);

    const again = await api
      .post('/api/invoices/drafts')
      .set('Authorization', auth)
      .send({ workshopOrderId: orderId })
      .expect(409);
    expect(again.body.code).toBe('WORKSHOP_ORDER_ALREADY_INVOICED');

    const added = await api
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set('Authorization', auth)
      .send({ title: 'Forgotten task' })
      .expect(201);

    const refused = await api
      .patch(`/api/invoices/${invoiceId}/issue`)
      .set('Authorization', auth)
      .expect(409);
    expect(refused.body.code).toBe('INVOICE_ISSUE_ORDER_NOT_COMPLETED');

    const deleted = await api
      .delete(`/api/workshop/orders/${orderId}/tasks/${added.body.id}`)
      .set('Authorization', auth)
      .expect(200);
    expect(deleted.body.status).toBe('COMPLETED');

    await api
      .patch(`/api/invoices/${invoiceId}/issue`)
      .set('Authorization', auth)
      .expect(200);
  });

  it('deletes a billed task under a draft, which then counts as stale', async () => {
    const { api, auth, orderId, taskId, invoiceId } =
      await createCompletedOrderWithDraft(92000);

    await api
      .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', auth)
      .expect(200);

    const draft = await api
      .get(`/api/sales/invoices/${invoiceId}`)
      .set('Authorization', auth)
      .expect(200);
    expect(draft.body.items[0]).toMatchObject({
      workshop_task_line_item_id: null,
      is_shop_supplies: false,
    });

    const refused = await api
      .patch(`/api/invoices/${invoiceId}/issue`)
      .set('Authorization', auth)
      .expect(409);
    expect(refused.body.code).toBe('INVOICE_DRAFT_STALE');
  });

  it('blocks deleting a task once the invoice is issued', async () => {
    const { api, auth, orderId, taskId, invoiceId } =
      await createCompletedOrderWithDraft(93000);
    await api
      .patch(`/api/invoices/${invoiceId}/issue`)
      .set('Authorization', auth)
      .expect(200);

    const refused = await api
      .delete(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', auth)
      .expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_ALREADY_INVOICED');
  });
});
