import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Workshop billing after a credit note (e2e, AUT-4049)', () => {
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
    await prisma.creditNoteItem.deleteMany();
    await prisma.creditNote.deleteMany();
    // The stock ledger refuses deletes (immutable), so it is truncated before the lines it points at.
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "inventory_transactions" CASCADE;',
    );
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);
  const api = () => request(app.getHttpServer());

  async function createPickedAndFinishedOrder() {
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const suffix = randomUUID().slice(0, 8);
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4049-${suffix}`,
        name: 'Brake pad',
        cost_price: 12,
        retail_price: 40,
      },
    });
    const bin = (code: string, type: 'bin' | 'staging_tote' = 'bin') =>
      prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `${code}-${suffix}`,
          name: code,
          type,
        },
      });
    const source = await bin('SRC');
    const staging = await bin('STG', 'staging_tote');
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: source.id,
        quantity_on_hand: 10,
      },
    });

    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await auth(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title: 'Brakes' })
      .expect(201);
    const taskId = task.body.id as string;
    await auth(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: catalogItem.sku,
            description: catalogItem.name,
            qty: 2,
            unitPrice: 40,
            catalogItemId: catalogItem.id,
          },
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Fit pads',
            qty: 1,
            unitPrice: 40,
          },
        ],
      })
      .expect(200);
    const partLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
    });
    await auth(api().post(`/api/workshop/orders/${orderId}/pick-parts`)).send({
      destinationLocationId: staging.id,
      items: [
        {
          workshopTaskLineItemId: partLine.id,
          quantity: 2,
          sourceLocationId: source.id,
        },
      ],
    });
    const reservation = await prisma.partsReservation.findFirstOrThrow({
      where: { workshop_task_line_item_id: partLine.id },
    });
    await auth(api().post(`/api/parts-reservations/${reservation.id}/consume`))
      .send({ quantity: 2 })
      .expect(201);
    await auth(api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`))
      .send({ status: 'DONE' })
      .expect(200);
    return { orderId, taskId };
  }

  async function issueInvoiceFor(orderId: string) {
    const draft = await auth(
      api().post(`/api/workshop/orders/${orderId}/create-invoice`),
    ).expect(201);
    const issued = await auth(
      api().patch(`/api/invoices/${draft.body.id}/issue`),
    ).expect(200);
    return issued.body as {
      id: string;
      total_net: string;
      items: Array<{ description: string }>;
    };
  }

  // The credit date follows the invoice's own day, so the test does not depend on the clock.
  async function invoiceDay(invoiceId: string) {
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date_day: true },
    });
    return invoice.date_day.toISOString().slice(0, 10);
  }

  async function credit(
    invoiceId: string,
    body: Record<string, unknown> = { mode: 'FULL' },
  ) {
    const draft = await auth(
      api().post(`/api/invoices/${invoiceId}/credit-notes`),
    )
      .send({
        date: await invoiceDay(invoiceId),
        reason: 'Wrong price',
        ...body,
      })
      .expect(201);
    await auth(api().post(`/api/credit-notes/${draft.body.id}/finalize`))
      .send({
        expectedVersion: draft.body.version,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
  }

  const orderDetail = async (orderId: string) =>
    (await auth(api().get(`/api/workshop/orders/${orderId}`)).expect(200)).body;

  async function stockBookings() {
    return {
      transactions: await prisma.inventoryTransaction.count(),
      onHand: (
        await prisma.inventoryStock.findMany({ orderBy: { id: 'asc' } })
      ).map((row) => Number(row.quantity_on_hand)),
      consumed: (
        await prisma.partsReservation.findMany({ orderBy: { id: 'asc' } })
      ).map((row) => Number(row.quantity_consumed)),
    };
  }

  async function changeLines(
    orderId: string,
    taskId: string,
    change: (
      items: Array<Record<string, unknown>>,
    ) => Array<Record<string, unknown>>,
  ) {
    const detail = await orderDetail(orderId);
    const task = detail.tasks.find((t: { id: string }) => t.id === taskId);
    const items = task.lineItems.map((line: Record<string, unknown>) => ({
      id: line.id,
      type: line.type,
      itemNo: line.itemNo,
      description: line.description,
      qty: line.qty,
      unitPrice: line.unitPrice,
      ...(line.catalogItemId ? { catalogItemId: line.catalogItemId } : {}),
    }));
    await auth(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: task.lineItemsVersion,
        items: change(items),
      })
      .expect(200);
  }

  it('reopens the order after a full credit, takes a price change and re-issues without booking stock again', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(orderId);
    expect(Number(first.total_net)).toBe(120);
    const booked = await stockBookings();

    await credit(first.id);

    const reopened = await orderDetail(orderId);
    expect(reopened.status).toBe('COMPLETED');
    expect(reopened.invoice).toBeNull();
    expect(reopened.invoices).toEqual([
      expect.objectContaining({
        id: first.id,
        fully_credited_at: expect.any(String),
        creditNotes: [
          expect.objectContaining({ credit_number: expect.any(String) }),
        ],
      }),
    ]);

    await changeLines(orderId, taskId, (items) =>
      items.map((item) =>
        item.type === 'LABOR' ? { ...item, unitPrice: 20 } : item,
      ),
    );
    const second = await issueInvoiceFor(orderId);

    expect(second.id).not.toBe(first.id);
    expect(Number(second.total_net)).toBe(100);
    expect(await stockBookings()).toEqual(booked);
    const after = await orderDetail(orderId);
    expect(after.status).toBe('INVOICED');
    expect(after.invoice.id).toBe(second.id);
  });

  it('keeps the order invoiced after a partial credit and reopens once the parts add up to the invoice', async () => {
    const { orderId } = await createPickedAndFinishedOrder();
    const invoice = await issueInvoiceFor(orderId);
    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: invoice.id },
      orderBy: { position: 'asc' },
    });

    await credit(invoice.id, {
      mode: 'PARTIAL',
      lines: [{ originalItemId: items[0].id, quantity: '1' }],
    });
    expect((await orderDetail(orderId)).status).toBe('INVOICED');
    const refused = await auth(
      api().post(`/api/workshop/orders/${orderId}/create-invoice`),
    ).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_ALREADY_INVOICED');

    await credit(invoice.id);
    expect((await orderDetail(orderId)).status).toBe('COMPLETED');
  });

  it('bills only the new line on a supplementary invoice and keeps the first one', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(orderId);
    const booked = await stockBookings();

    await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
    const nothingNew = await auth(
      api().post(`/api/workshop/orders/${orderId}/create-invoice`),
    ).expect(409);
    expect(nothingNew.body.code).toBe('WORKSHOP_ORDER_NOTHING_NEW_TO_BILL');

    await changeLines(orderId, taskId, (items) => [
      ...items,
      {
        type: 'LABOR',
        itemNo: 'LAB-2',
        description: 'Forgotten hour',
        qty: 1,
        unitPrice: 90,
      },
    ]);
    const second = await issueInvoiceFor(orderId);

    expect(second.items.map((item) => item.description)).toEqual([
      'Forgotten hour',
    ]);
    expect(Number(second.total_net)).toBe(90);
    expect(await stockBookings()).toEqual(booked);
    const after = await orderDetail(orderId);
    expect(after.status).toBe('INVOICED');
    expect(after.invoices.map((i: { id: string }) => i.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    expect(after.billedLineItemIds).toHaveLength(2);
  });

  it('refuses a supplementary billing for an order that is not invoiced or not found', async () => {
    const { orderId } = await createPickedAndFinishedOrder();
    const refused = await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_NOT_INVOICED');
    await auth(
      api().post(`/api/workshop/orders/${randomUUID()}/supplementary-billing`),
    ).expect(404);
  });
});
