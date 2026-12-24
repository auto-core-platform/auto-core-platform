import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';

describe('Workshop invoice draft staleness (e2e, AUT-2422)', () => {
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

  type LineInput = { description: string; unitPrice: number; id?: string };

  async function saveLines(
    orderId: string,
    taskId: string,
    version: number,
    lines: LineInput[],
  ) {
    const res = await auth(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: version,
        items: lines.map((line, index) => ({
          type: 'LABOR',
          itemNo: `LAB-${index}`,
          description: line.description,
          qty: 1,
          unitPrice: line.unitPrice,
          ...(line.id ? { id: line.id } : {}),
        })),
      })
      .expect(200);
    return res.body.tasks[0].lineItems as Array<{
      id: string;
      description: string;
    }>;
  }

  /** An order with one task that carries one labor line. */
  async function createOrderWithLine(line: LineInput) {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await auth(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title: 'Service' })
      .expect(201);
    const taskId = task.body.id as string;
    const [firstLine] = await saveLines(orderId, taskId, 0, [line]);
    return { orderId, taskId, firstLine };
  }

  async function finishTaskAndDraft(orderId: string, taskId: string) {
    await auth(api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`))
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    return draft.body;
  }

  /** A COMPLETED order with one labor line and a draft invoice made from it. */
  async function createOrderWithDraft() {
    const created = await createOrderWithLine({
      description: 'Inspection',
      unitPrice: 100,
    });
    const draft = await finishTaskAndDraft(created.orderId, created.taskId);
    return { ...created, invoiceId: draft.id as string };
  }

  async function addLoanerLine(
    orderId: string,
    taskId: string,
    firstLine: { id: string; description: string },
  ) {
    await saveLines(orderId, taskId, 1, [
      { ...firstLine, unitPrice: 100 },
      { description: 'Loaner car', unitPrice: 50 },
    ]);
  }

  it('refuses to issue a draft that no longer matches the order and leaves it unnumbered', async () => {
    const { orderId, taskId, invoiceId, firstLine } =
      await createOrderWithDraft();
    await addLoanerLine(orderId, taskId, firstLine);

    const res = await auth(
      api().patch(`/api/invoices/${invoiceId}/issue`),
    ).expect(409);

    expect(res.body.code).toBe('INVOICE_DRAFT_STALE');
    expect(res.body.changes.added).toEqual(['Loaner car']);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.status).toBe('DRAFT');
    expect(invoice.invoice_number).toBeNull();
  });

  it('regenerates the draft from the current order and issues it with the correct totals', async () => {
    const { orderId, taskId, invoiceId, firstLine } =
      await createOrderWithDraft();
    await addLoanerLine(orderId, taskId, firstLine);

    const regenerated = await auth(
      api().patch(`/api/invoices/${invoiceId}/regenerate`),
    ).expect(200);
    expect(
      regenerated.body.items
        .map((i: { description: string }) => i.description)
        .sort(),
    ).toEqual(['Inspection', 'Loaner car']);

    const issued = await auth(
      api().patch(`/api/invoices/${invoiceId}/issue`),
    ).expect(200);
    expect(issued.body.status).toBe('ISSUED');
    expect(issued.body.invoice_number).toBeTruthy();
    expect(Number(issued.body.total_net)).toBeCloseTo(150);
  });

  it('AUT-4046 stores a line discount on the draft and keeps it through regenerate and issue', async () => {
    const { orderId, taskId, invoiceId, firstLine } =
      await createOrderWithDraft();
    const draft = await prisma.invoiceItem.findFirstOrThrow({
      where: { invoice_id: invoiceId, tenant_id: tenantId },
    });
    await auth(api().patch(`/api/invoices/${invoiceId}/discounts`))
      .send({
        lineItems: [
          { id: draft.id, discountType: 'PERCENTAGE', discountValue: 10 },
        ],
      })
      .expect(200);
    const stored = () =>
      prisma.invoice.findFirstOrThrow({
        where: { id: invoiceId, tenant_id: tenantId },
      });
    expect(Number((await stored()).total_net)).toBeCloseTo(90);

    await addLoanerLine(orderId, taskId, firstLine);
    await auth(api().patch(`/api/invoices/${invoiceId}/regenerate`)).expect(
      200,
    );
    expect(Number((await stored()).total_net)).toBeCloseTo(140);

    const issued = await auth(
      api().patch(`/api/invoices/${invoiceId}/issue`),
    ).expect(200);
    expect(Number(issued.body.total_net)).toBeCloseTo(140);
  });

  it('issues a draft that matches its order as before', async () => {
    const { invoiceId } = await createOrderWithDraft();
    const issued = await auth(
      api().patch(`/api/invoices/${invoiceId}/issue`),
    ).expect(200);
    expect(issued.body.status).toBe('ISSUED');
    expect(Number(issued.body.total_net)).toBeCloseTo(100);
  });

  it('discards a draft so the order can create a new one', async () => {
    const { orderId, invoiceId } = await createOrderWithDraft();

    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);

    expect(await prisma.invoice.count({ where: { id: invoiceId } })).toBe(0);
    const again = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    expect(again.body.id).not.toBe(invoiceId);
  });

  it('leaves no reservation without a line when regenerate is refused for open part work and the draft is discarded', async () => {
    const { orderId, taskId, invoiceId, firstLine } =
      await createOrderWithDraft();
    await addLoanerLine(orderId, taskId, firstLine);
    const added = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, description: 'Loaner car' },
    });
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: added.id,
        quantity: 1,
        kind: 'ON_HAND',
        status: 'OPEN',
      },
    });
    const before = await prisma.partsReservation.count();

    await auth(api().patch(`/api/invoices/${invoiceId}/regenerate`)).expect(
      409,
    );
    await auth(api().delete(`/api/invoices/${invoiceId}`)).expect(200);

    expect(await prisma.partsReservation.count()).toBe(before);
    const reservations = await prisma.partsReservation.findMany({
      include: { workshop_task_line_item: { select: { id: true } } },
    });
    expect(reservations.every((r) => r.workshop_task_line_item?.id)).toBe(true);
  });

  it('never discards an issued invoice', async () => {
    const { invoiceId } = await createOrderWithDraft();
    await auth(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);

    const refused = await auth(
      api().delete(`/api/invoices/${invoiceId}`),
    ).expect(409);
    expect(refused.body.code).toBe('INVOICE_NOT_DRAFT');
    const reissued = await auth(
      api().patch(`/api/invoices/${invoiceId}/issue`),
    ).expect(409);
    expect(reissued.body.code).toBe('INVOICE_NOT_DRAFT');

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(invoice.status).toBe('ISSUED');
  });
  it('AUT-2641 issues once and consumes one invoice number when the issue request is sent twice at the same time', async () => {
    const { invoiceId } = await createOrderWithDraft();

    const responses = await Promise.all(
      [1, 2].map(() => auth(api().patch(`/api/invoices/${invoiceId}/issue`))),
    );

    // The second request may get the issued invoice back or be refused, but never a second number.
    const issued = responses.filter((res) => res.status === 200);
    expect(issued.length).toBeGreaterThanOrEqual(1);
    const numbers = new Set(
      issued.map((res) => res.body.invoice_number as string),
    );
    expect(numbers.size).toBe(1);
    const [number] = [...numbers];

    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(stored.status).toBe('ISSUED');
    expect(stored.invoice_number).toBe(number);

    // The sequence advanced by exactly one: the next issued invoice gets the following number.
    const next = await createOrderWithDraft();
    const nextIssued = await auth(
      api().patch(`/api/invoices/${next.invoiceId}/issue`),
    ).expect(200);
    const sequenceOf = (value: string) => Number(value.split('-').at(-1));
    expect(sequenceOf(nextIssued.body.invoice_number as string)).toBe(
      sequenceOf(number) + 1,
    );
  });

  it('AUT-4048 previews the shop supplies before the draft exists with the amounts the draft then carries', async () => {
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: {
        shop_supplies_enabled: true,
        shop_supplies_percent: 3,
        shop_supplies_cap_net: 15,
      },
    });
    try {
      const { orderId, taskId } = await createOrderWithLine({
        description: 'Inspection',
        unitPrice: 200,
      });

      const preview = await auth(
        api().get(`/api/workshop/orders/${orderId}/billing-preview`),
      ).expect(200);
      expect(preview.body.shop_supplies).toEqual({
        percent: '3',
        net: '6.00',
        tax_rate: '20.00',
      });

      const draft = await finishTaskAndDraft(orderId, taskId);
      const surcharge = draft.items.find(
        (item: { is_shop_supplies?: boolean }) => item.is_shop_supplies,
      );
      expect(Number(surcharge.unit_price)).toBe(6);
      expect(Number(draft.total_gross)).toBeCloseTo(247.2);

      // Another tenant's order id answers like an unknown one.
      await auth(
        api().get(`/api/workshop/orders/unknown-order/billing-preview`),
      ).expect(404);
    } finally {
      await prisma.legalEntity.updateMany({
        where: { tenant_id: tenantId },
        data: { shop_supplies_enabled: false },
      });
    }
  });

  /** Issue and a second draft change queue behind a held invoice row; the issue is first. */
  async function issueThen(
    invoiceId: string,
    change: () => request.Test,
  ): Promise<[request.Response, request.Response]> {
    const pending: Array<Promise<request.Response>> = [];
    await basePrisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
        for (const send of [
          () => auth(api().patch(`/api/invoices/${invoiceId}/issue`)),
          change,
        ]) {
          pending.push(send().then((res) => res));
          await waitForBlockedLock(basePrisma, pending.length);
        }
      },
      { timeout: 20_000 },
    );
    const [issued, changed] = await Promise.all(pending);
    return [issued, changed];
  }

  it.each([
    [
      'regenerate',
      (id: string) => auth(api().patch(`/api/invoices/${id}/regenerate`)),
    ],
    ['discard', (id: string) => auth(api().delete(`/api/invoices/${id}`))],
  ])(
    'AUT-3317: %s behind a running issue gets 409 INVOICE_NOT_DRAFT and leaves the issued lines',
    async (_name, change) => {
      const { invoiceId } = await createOrderWithDraft();
      const before = await prisma.invoiceItem.findMany({
        where: { invoice_id: invoiceId },
        select: { id: true },
      });

      const [issued, changed] = await issueThen(invoiceId, () =>
        change(invoiceId),
      );

      expect([issued.status, changed.status]).toEqual([200, 409]);
      expect(changed.body.code).toBe('INVOICE_NOT_DRAFT');
      expect(
        await prisma.invoiceItem.findMany({
          where: { invoice_id: invoiceId },
          select: { id: true },
        }),
      ).toEqual(before);
    },
  );
});
