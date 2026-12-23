import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HANDOVER_TRACKING_SINCE } from '../src/workshop/workshop-board-pickup.helpers.js';
import {
  createCompletedWorkshopOrder,
  createWorkshopInvoicingSuite,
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
  const createCompletedOrder = () =>
    createCompletedWorkshopOrder({ app, prisma, authToken, customerId });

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
