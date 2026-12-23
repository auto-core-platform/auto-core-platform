import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createCompletedWorkshopOrder,
  createWorkshopInvoicingSuite,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Vehicle handover around the invoice (AUT-3325 e2e)', () => {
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
    // The shared dispose helper knows no payments; they hold the invoices.
    await prisma.payment.deleteMany();
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);
  const createCompletedOrder = () =>
    createCompletedWorkshopOrder({ app, prisma, authToken, customerId });
  const handOver = (orderId: string) =>
    auth(api().post(`/api/workshop/orders/${orderId}/handover`)).expect(200);

  /** Issues the invoice of the order and pays it by bank transfer. */
  async function invoiceAndPay(orderId: string) {
    const draft = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    const issued = await auth(
      api().patch(`/api/invoices/${draft.body.id}/issue`),
    ).expect(200);
    const paid = await auth(
      api().post(`/api/invoices/${draft.body.id}/transfer-payments`),
    )
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: String(issued.body.date).slice(0, 10),
        amount: Number(issued.body.total_gross).toFixed(2),
        reference: 'Counter payment',
      })
      .expect(201);
    expect(paid.body.invoiceStatus).toBe('PAID');
  }

  async function expectHandedOverInvoicedOrder(
    orderId: string,
    handedOverAt: string,
  ) {
    const detail = await auth(
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    expect(detail.body.status).toBe('INVOICED');
    expect(detail.body.vehicle_handed_over_at).toBe(handedOverAt);
  }

  it('hands over after the invoice was issued and paid and repeats the first handover', async () => {
    const orderId = await createCompletedOrder();
    await invoiceAndPay(orderId);

    const first = await handOver(orderId);
    const again = await handOver(orderId);

    expect(again.body).toEqual(first.body);
    await expectHandedOverInvoicedOrder(
      orderId,
      first.body.vehicleHandedOverAt,
    );
  });

  it('returns the handover recorded before the invoice once the order is INVOICED', async () => {
    const orderId = await createCompletedOrder();
    const first = await handOver(orderId);
    await invoiceAndPay(orderId);

    const again = await handOver(orderId);

    expect(again.body).toEqual(first.body);
    await expectHandedOverInvoicedOrder(
      orderId,
      first.body.vehicleHandedOverAt,
    );
  });
});
