import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

/** AUT-3353: the discount the order editor sends reaches the order, the invoice draft and the database. */
describe('Sales order line discount (e2e, AUT-3353)', () => {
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
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.salesOrderItem.deleteMany();
    await prisma.salesOrder.deleteMany();
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);

  const line = { description: 'Arbeit', quantity: 1, unit_price: 80, tax_rate: 20 };
  const tenPercent = { line_discount_type: 'PERCENTAGE', line_discount_value: 10 };

  async function createOrder() {
    const res = await auth(api().post('/api/sales-orders'))
      .send({ customer_id: customerId, items: [line] })
      .expect(201);
    return { orderId: res.body.id as string, itemId: res.body.items[0].id as string };
  }

  const storedOrder = (orderId: string) =>
    prisma.salesOrder.findFirstOrThrow({
      where: { id: orderId },
      include: { items: true },
    });

  it('stored order and invoice draft totals match the database after 10 percent', async () => {
    const { orderId, itemId } = await createOrder();

    const updated = await auth(api().patch(`/api/sales-orders/${orderId}`))
      .send({ items: [{ id: itemId, ...line, ...tenPercent }] })
      .expect(200);

    const order = await storedOrder(orderId);
    expect(order.items[0].line_discount_type).toBe('PERCENTAGE');
    expect(Number(order.items[0].line_discount_value)).toBe(10);
    expect(Number(order.items[0].total)).toBe(72);
    expect(Number(order.total_amount)).toBe(72);
    expect(Number(updated.body.total_amount)).toBe(72);

    const created = await auth(
      api().post(`/api/sales-orders/${orderId}/create-invoice`),
    ).expect(201);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: created.body.id as string },
      include: { items: true },
    });
    expect(invoice.items[0].line_discount_type).toBe('PERCENTAGE');
    expect(Number(invoice.items[0].line_discount_value)).toBe(10);
    expect(Number(invoice.total_net)).toBe(72);
    expect(Number(invoice.total_tax)).toBe(14.4);
    expect(Number(invoice.total_gross)).toBe(86.4);
    expect(Number(created.body.total_gross)).toBe(86.4);
  });

  it('saving the line without discount fields removes the stored discount', async () => {
    const { orderId, itemId } = await createOrder();
    await auth(api().patch(`/api/sales-orders/${orderId}`))
      .send({ items: [{ id: itemId, ...line, ...tenPercent }] })
      .expect(200);

    await auth(api().patch(`/api/sales-orders/${orderId}`))
      .send({ items: [{ id: itemId, ...line }] })
      .expect(200);

    const order = await storedOrder(orderId);
    expect(order.items[0].line_discount_type).toBeNull();
    expect(order.items[0].line_discount_value).toBeNull();
    expect(Number(order.total_amount)).toBe(80);
  });
});
