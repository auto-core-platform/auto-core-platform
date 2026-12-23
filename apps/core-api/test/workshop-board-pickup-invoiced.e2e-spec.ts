import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HANDOVER_TRACKING_SINCE } from '../src/workshop/workshop-board-pickup.helpers.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Board pickup section around issuing an invoice (AUT-3738 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);

  /** A COMPLETED order with one labor line. */
  async function createCompletedOrder() {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await auth(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title: 'Service' })
      .expect(201);
    const taskPath = `/api/workshop/orders/${orderId}/tasks/${task.body.id}`;
    await auth(api().patch(`${taskPath}/line-items`))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Inspection',
            qty: 1,
            unitPrice: 100,
          },
        ],
      })
      .expect(200);
    await auth(api().patch(taskPath)).send({ status: 'DONE' }).expect(200);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    return orderId;
  }

  it('keeps the car when a draft from before handover tracking is issued', async () => {
    const orderId = await createCompletedOrder();
    const draft = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const draftDay = new Date(HANDOVER_TRACKING_SINCE.getTime() - 1);
    await prisma.invoice.update({
      where: { id: draft.body.id },
      data: { date: draftDay },
    });

    await auth(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(200);

    const board = await auth(api().get('/api/workshop/board/active')).expect(
      200,
    );
    expect(
      board.body.completed.find((row: { id: string }) => row.id === orderId),
    ).toMatchObject({ status: 'INVOICED', invoiceState: 'OPEN' });
  });
});
