import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopOrderWithTask,
  disposeWorkshopInvoicingSuite,
  type WorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

describe('Workshop billing after a credit note (e2e, AUT-4049)', () => {
  let suite: WorkshopInvoicingSuite;
  let prisma: PrismaService;

  beforeAll(async () => {
    suite = await createWorkshopInvoicingSuite();
    ({ prisma } = suite);
  });

  afterAll(async () => {
    await prisma.creditNoteItem.deleteMany();
    await prisma.creditNote.deleteMany();
    // The stock ledger refuses deletes (immutable), so it is truncated before the lines it points at.
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "inventory_transactions" CASCADE;',
    );
    await disposeWorkshopInvoicingSuite(suite);
  });

  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${suite.authToken}`);
  const api = () => request(suite.app.getHttpServer());

  async function createPickedAndFinishedOrder() {
    const siteId = await resolveTestMainSiteId(
      suite.basePrisma,
      suite.tenantId,
    );
    const suffix = randomUUID().slice(0, 8);
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: suite.tenantId,
        sku: `AUT4049-${suffix}`,
        name: 'Brake pad',
        cost_price: 12,
        retail_price: 40,
      },
    });
    const bin = (code: string, type: 'bin' | 'staging_tote' = 'bin') =>
      prisma.storageLocation.create({
        data: {
          tenant_id: suite.tenantId,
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
        tenant_id: suite.tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: source.id,
        quantity_on_hand: 10,
      },
    });

    const { orderId, taskId } = await createWorkshopOrderWithTask(
      suite,
      'Brakes',
    );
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
    return {
      orderId,
      taskId,
      partLineId: partLine.id,
      reservationId: reservation.id,
      catalogItem,
      sourceId: source.id,
      stagingId: staging.id,
    };
  }

  const lineUrl = (
    order: { orderId: string; taskId: string },
    lineId: string,
    action: 'undo-issue' | 'return-staged',
  ) =>
    `/api/workshop/orders/${order.orderId}/tasks/${order.taskId}/line-items/${lineId}/${action}`;

  async function setTaskStatus(
    order: { orderId: string; taskId: string },
    status: 'IN_PROGRESS' | 'DONE',
  ) {
    await auth(
      api().patch(
        `/api/workshop/orders/${order.orderId}/tasks/${order.taskId}`,
      ),
    )
      .send({ status })
      .expect(200);
  }

  const onHand = async (locationId: string) =>
    Number(
      (
        await prisma.inventoryStock.findFirstOrThrow({
          where: { location_id: locationId },
        })
      ).quantity_on_hand,
    );

  const BILLED = 'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED';

  async function expectUndoRefused(
    order: { orderId: string; taskId: string },
    lineId: string,
  ) {
    const res = await auth(
      api().post(lineUrl(order, lineId, 'undo-issue')),
    ).expect(409);
    expect(res.body.code).toBe(BILLED);
  }

  const createDraftFor = async (orderId: string) =>
    (
      await auth(
        api().post(`/api/workshop/orders/${orderId}/create-invoice`),
      ).expect(201)
    ).body;

  const issueDraft = async (draftId: string) =>
    (await auth(api().patch(`/api/invoices/${draftId}/issue`)).expect(200))
      .body as {
      id: string;
      invoice_number: string;
      total_net: string;
      items: Array<{ description: string }>;
    };

  const issueInvoiceFor = async (orderId: string) =>
    issueDraft((await createDraftFor(orderId)).id);

  const changeDiscounts = async (
    draftId: string,
    body: Record<string, unknown>,
  ) =>
    (
      await auth(api().patch(`/api/invoices/${draftId}/discounts`))
        .send(body)
        .expect(200)
    ).body;

  /** An issued invoice of the order with a discount on the whole document. */
  async function issueDiscountedInvoice(
    orderId: string,
    globalDiscountType: 'PERCENTAGE' | 'FLAT_AMOUNT',
    globalDiscountValue: number,
  ) {
    const draft = await createDraftFor(orderId);
    await changeDiscounts(draft.id, {
      globalDiscountType,
      globalDiscountValue,
    });
    return issueDraft(draft.id);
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
    return draft.body as { id: string };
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

  /** The task's lines as the line editor sends them back. */
  async function editorLines(orderId: string, taskId: string) {
    const detail = await orderDetail(orderId);
    const task = detail.tasks.find((t: { id: string }) => t.id === taskId);
    const items: Array<Record<string, unknown>> = task.lineItems.map(
      (line: Record<string, unknown>) => ({
        id: line.id,
        type: line.type,
        itemNo: line.itemNo,
        description: line.description,
        qty: line.qty,
        unitPrice: line.unitPrice,
        ...(line.catalogItemId ? { catalogItemId: line.catalogItemId } : {}),
      }),
    );
    return { task, items };
  }

  async function changeLines(
    orderId: string,
    taskId: string,
    change: (
      items: Array<Record<string, unknown>>,
    ) => Array<Record<string, unknown>>,
  ) {
    const { task, items } = await editorLines(orderId, taskId);
    await auth(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    )
      .send({
        expectedLineItemsVersion: task.lineItemsVersion,
        items: change(items),
      })
      .expect(200);
  }

  it('AUT-4423 freezes order number, mileage, units and part numbers on the invoice and its credit note', async () => {
    const { orderId, catalogItem } = await createPickedAndFinishedOrder();
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { odometer: 45200 },
    });
    await prisma.catalogItem.update({
      where: { id: catalogItem.id },
      data: { unit: 'l' },
    });
    const { order_number } = await orderRow(orderId);
    const invoice = await issueInvoiceFor(orderId);

    // Later changes of the order and the part do not reach the issued documents.
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { odometer: 99999 },
    });
    await prisma.catalogItem.update({
      where: { id: catalogItem.id },
      data: { sku: `${catalogItem.sku}-NEW`, unit: 'kg' },
    });
    const note = await credit(invoice.id);

    const frozen = {
      order_number,
      mileage: 45200,
      items: expect.arrayContaining([
        expect.objectContaining({ unit: 'l', part_number: catalogItem.sku }),
        expect.objectContaining({ unit: 'h' }),
      ]),
    };
    const storedInvoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(storedInvoice.snapshot).toMatchObject(frozen);
    const storedNote = await prisma.creditNote.findFirstOrThrow({
      where: { id: note.id },
    });
    expect(storedNote.snapshot).toMatchObject(frozen);
  });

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

  it('AUT-4829 takes the percentage discount over after a full credit and names the credited invoice until it is changed', async () => {
    const { orderId } = await createPickedAndFinishedOrder();
    const first = await issueDiscountedInvoice(orderId, 'PERCENTAGE', 10);
    expect(Number(first.total_net)).toBe(108);
    await credit(first.id);

    const draft = await createDraftFor(orderId);

    const takeover = {
      invoice_number: first.invoice_number,
      type: 'PERCENTAGE',
      value: '10.00',
      taken_over: true,
    };
    expect(Number(draft.total_net)).toBe(108);
    expect(draft.discount_takeover).toEqual(takeover);
    const detail = await auth(
      api().get(`/api/sales/invoices/${draft.id}`),
    ).expect(200);
    expect(Number(detail.body.total_net)).toBe(108);
    expect(detail.body.discount_takeover).toEqual(takeover);

    const linesOnly = await changeDiscounts(draft.id, {
      lineItems: [
        {
          id: draft.items[0].id,
          discountType: 'PERCENTAGE',
          discountValue: 5,
        },
      ],
    });
    expect(linesOnly.discount_takeover).toEqual(takeover);

    const changed = await changeDiscounts(draft.id, {
      globalDiscountType: 'PERCENTAGE',
      globalDiscountValue: 15,
    });
    expect(Number(changed.global_discount_value)).toBe(15);
    expect(changed.discount_takeover).toBeUndefined();
  });

  it('AUT-4829 drops a taken-over amount once the refreshed draft is below it', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueDiscountedInvoice(orderId, 'FLAT_AMOUNT', 110);
    await credit(first.id);
    const takeover = {
      invoice_number: first.invoice_number,
      type: 'FLAT_AMOUNT',
      value: '110.00',
    };

    const draft = await createDraftFor(orderId);
    expect(draft.global_discount_type).toBe('FLAT_AMOUNT');
    expect(Number(draft.global_discount_value)).toBe(110);
    expect(Number(draft.total_net)).toBe(10);
    expect(draft.discount_takeover).toEqual({ ...takeover, taken_over: true });

    await changeLines(orderId, taskId, (items) =>
      items.map((item) =>
        item.type === 'LABOR' ? { ...item, unitPrice: 20 } : item,
      ),
    );
    const refreshed = await auth(
      api().patch(`/api/invoices/${draft.id}/regenerate`),
    ).expect(200);

    expect(Number(refreshed.body.total_net)).toBe(100);
    expect(refreshed.body.global_discount_type).toBeNull();
    expect(refreshed.body.global_discount_value).toBeNull();
    expect(refreshed.body.discount_takeover).toEqual({
      ...takeover,
      taken_over: false,
    });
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

  it('AUT-2954 reverses the credit note of the first invoice although a supplementary one exists', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(orderId);
    await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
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
    await issueInvoiceFor(orderId);
    const note = await credit(first.id);
    const stored = await prisma.creditNote.findFirstOrThrow({
      where: { id: note.id },
    });

    await auth(api().post(`/api/credit-notes/${note.id}/reversal`))
      .send({ expectedVersion: stored.version })
      .expect(201);

    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(order).toMatchObject({ status: 'INVOICED', billing_round: 1 });
  });

  it('AUT-2954 blocks the reversal once a regenerated supplementary draft bills the credited lines', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(orderId);
    await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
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
    const draft = await auth(
      api().post(`/api/workshop/orders/${orderId}/create-invoice`),
    ).expect(201);
    const note = await credit(first.id);
    await auth(api().patch(`/api/invoices/${draft.body.id}/regenerate`)).expect(
      200,
    );
    await auth(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(200);
    const stored = await prisma.creditNote.findFirstOrThrow({
      where: { id: note.id },
    });

    const refused = await auth(
      api().post(`/api/credit-notes/${note.id}/reversal`),
    )
      .send({ expectedVersion: stored.version })
      .expect(409);
    expect(refused.body.code).toBe('CREDIT_NOTE_REVERSAL_ORDER_REBILLED');
  });

  async function reverse(noteId: string, status: number) {
    const stored = await prisma.creditNote.findFirstOrThrow({
      where: { id: noteId },
    });
    return auth(api().post(`/api/credit-notes/${noteId}/reversal`))
      .send({ expectedVersion: stored.version })
      .expect(status);
  }

  const orderRow = (orderId: string) =>
    prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } });

  it('AUT-2954 keeps the order open for a line added after the credit note', async () => {
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(orderId);
    const note = await credit(first.id);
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

    await reverse(note.id, 201);

    expect(await orderRow(orderId)).toMatchObject({
      status: 'COMPLETED',
      billing_round: 1,
    });
    const second = await issueInvoiceFor(orderId);
    expect(second.items.map((item) => item.description)).toEqual([
      'Forgotten hour',
    ]);
    expect((await orderRow(orderId)).status).toBe('INVOICED');
  });

  it('AUT-2954 restores an order whose internal line is on no invoice (split invoicing)', async () => {
    const setSplitInvoicing = (enabled: boolean) =>
      prisma.financeSettings.updateMany({
        where: { tenant_id: suite.tenantId },
        data: { split_invoicing_enabled: enabled },
      });
    const { orderId, taskId } = await createPickedAndFinishedOrder();
    // The line editor only takes an internal line while split invoicing is on.
    await setSplitInvoicing(true);
    try {
      await changeLines(orderId, taskId, (items) => [
        ...items,
        {
          type: 'LABOR',
          itemNo: 'LAB-INT',
          description: 'Internal check',
          qty: 1,
          unitPrice: 30,
          costBearer: 'INTERNAL',
        },
      ]);
      const first = await issueInvoiceFor(orderId);
      const note = await credit(first.id);

      await reverse(note.id, 201);

      expect(await orderRow(orderId)).toMatchObject({
        status: 'INVOICED',
        billing_round: 0,
      });
    } finally {
      await setSplitInvoicing(false);
    }
  });

  it('AUT-2954 refuses the reversal while a task is open again and allows it once done', async () => {
    const order = await createPickedAndFinishedOrder();
    const first = await issueInvoiceFor(order.orderId);
    const note = await credit(first.id);
    await setTaskStatus(order, 'IN_PROGRESS');

    const refused = await reverse(note.id, 409);
    expect(refused.body.code).toBe('CREDIT_NOTE_REVERSAL_ORDER_NOT_COMPLETED');

    await setTaskStatus(order, 'DONE');
    await reverse(note.id, 201);
    expect(await orderRow(order.orderId)).toMatchObject({
      status: 'INVOICED',
      billing_round: 0,
    });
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

  it('AUT-4393 keeps a billed part out of stock after supplementary billing and reopening, until a full credit note', async () => {
    const order = await createPickedAndFinishedOrder();
    const { orderId, taskId, partLineId, reservationId, sourceId } = order;
    const invoice = await issueInvoiceFor(orderId);
    const booked = await stockBookings();

    // The ticket's steps come first: before the fix this undo answered 200 on the reopened order.
    await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
    await setTaskStatus(order, 'IN_PROGRESS');
    expect((await orderDetail(orderId)).status).toBe('IN_PROGRESS');
    await expectUndoRefused(order, partLineId);
    await setTaskStatus(order, 'DONE');
    expect((await orderDetail(orderId)).status).toBe('COMPLETED');
    await expectUndoRefused(order, partLineId);
    await setTaskStatus(order, 'IN_PROGRESS');

    const returned = await auth(
      api().post(lineUrl(order, partLineId, 'return-staged')),
    )
      .send({ returnLocationId: sourceId, stillNeeded: false })
      .expect(409);
    expect(returned.body.code).toBe(BILLED);

    const { task, items } = await editorLines(orderId, taskId);
    type Items = typeof items;
    const changes = [
      (all: Items) =>
        all.map((i) => (i.type === 'PART' ? { ...i, qty: 1 } : i)),
      (all: Items) =>
        all.map((i) => (i.type === 'PART' ? { ...i, unitPrice: 30 } : i)),
      (all: Items) => all.filter((i) => i.type !== 'PART'),
    ];
    for (const change of changes) {
      const res = await auth(
        api().patch(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`,
        ),
      )
        .send({
          expectedLineItemsVersion: task.lineItemsVersion,
          items: change(items),
          returnLocationId: sourceId,
        })
        .expect(409);
      expect(res.body.code).toBe(BILLED);
    }
    await setTaskStatus(order, 'DONE');
    expect(await stockBookings()).toEqual(booked);

    await credit(invoice.id);
    await setTaskStatus(order, 'IN_PROGRESS');
    await auth(api().post(lineUrl(order, partLineId, 'undo-issue'))).expect(
      200,
    );
    await auth(api().post(`/api/parts-reservations/${reservationId}/release`))
      .send({ returnLocationId: sourceId })
      .expect(201);
    expect(await onHand(sourceId)).toBe(10);
  });

  it('AUT-4393 refuses to release a reservation that still holds parts of a billed line', async () => {
    const order = await createPickedAndFinishedOrder();
    const { orderId, partLineId, reservationId, sourceId } = order;
    await issueInvoiceFor(orderId);
    // The state an undo left behind before this fix: the billed quantity is staged again.
    await prisma.partsReservation.update({
      where: { id: reservationId },
      data: { status: 'STAGED', quantity_consumed: 0, quantity_staged: 2 },
    });

    const res = await auth(
      api().post(`/api/parts-reservations/${reservationId}/release`),
    )
      .send({ returnLocationId: sourceId })
      .expect(409);

    expect(res.body.code).toBe(BILLED);
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: partLineId },
    });
    expect(Number(line.quantity)).toBe(2);
    expect(await onHand(sourceId)).toBe(8);
  });

  it('AUT-4393 still undoes a part that was added in the new billing round', async () => {
    const order = await createPickedAndFinishedOrder();
    const { orderId, taskId, catalogItem, sourceId, stagingId } = order;
    await issueInvoiceFor(orderId);
    // The same answer while the order is still INVOICED.
    await expectUndoRefused(order, order.partLineId);
    await auth(
      api().post(`/api/workshop/orders/${orderId}/supplementary-billing`),
    ).expect(200);
    await changeLines(orderId, taskId, (items) => [
      ...items,
      {
        type: 'PART',
        itemNo: catalogItem.sku,
        description: 'Second pad set',
        qty: 1,
        unitPrice: 40,
        catalogItemId: catalogItem.id,
      },
    ]);
    const added = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, description: 'Second pad set' },
    });
    await setTaskStatus(order, 'IN_PROGRESS');
    await auth(api().post(`/api/workshop/orders/${orderId}/pick-parts`))
      .send({
        destinationLocationId: stagingId,
        items: [
          {
            workshopTaskLineItemId: added.id,
            quantity: 1,
            sourceLocationId: sourceId,
          },
        ],
      })
      .expect(201);
    const reservation = await prisma.partsReservation.findFirstOrThrow({
      where: { workshop_task_line_item_id: added.id },
    });
    await auth(api().post(`/api/parts-reservations/${reservation.id}/consume`))
      .send({ quantity: 1 })
      .expect(201);

    await auth(api().post(lineUrl(order, added.id, 'undo-issue'))).expect(200);
    await auth(api().post(`/api/parts-reservations/${reservation.id}/release`))
      .send({ returnLocationId: sourceId })
      .expect(201);
    expect(await onHand(sourceId)).toBe(8);
  });
});
