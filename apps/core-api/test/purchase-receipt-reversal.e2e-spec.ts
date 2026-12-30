import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedAcceptingWorld,
  seedArticle,
  seedPurchaseOrder,
  seedReservedLine,
  type AcceptingWorld,
} from './helpers/scanner-accepting-fixtures.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('goods receipt reversal and correction (e2e, AUT-3287)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let world: AcceptingWorld;
  let other: TestTenantResult;
  let token: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    world = await seedAcceptingWorld(app, prisma, 'receipt-reversal');
    other = await createTestTenant(prisma, 'receipt-reversal-other');
    token = createTestAuthToken(app.get(AuthService), world.tenant);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(prisma, world.tenant.tenantId);
    await cleanupTestTenantGraph(prisma, other.tenantId);
    await teardownTestApp(app, prisma);
  });

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const receive = (
    orderId: string,
    items: Array<Record<string, unknown>>,
    document: Record<string, unknown> = {},
  ) =>
    api()
      .post(`/api/purchase-orders/${orderId}/receive`)
      .set(auth())
      .send({ items, ...document })
      .expect(201);

  const receiptsOf = async (orderId: string) =>
    (
      await api()
        .get(`/api/purchase-orders/${orderId}/receipts`)
        .set(auth())
        .expect(200)
    ).body as Array<Record<string, any>>;

  const reverse = (orderId: string, receiptId: string, reason = 'Falsch') =>
    api()
      .post(`/api/purchase-orders/${orderId}/receipts/${receiptId}/reverse`)
      .set(auth())
      .send({ reason });

  const historyOf = async (orderId: string) =>
    (
      await api()
        .get(`/api/purchase-orders/${orderId}/history`)
        .set(auth())
        .expect(200)
    ).body.data as Array<Record<string, any>>;

  const lineOf = (id: string) =>
    world.tp().purchaseOrderItem.findFirstOrThrow({ where: { id } });

  const statusOf = async (id: string) =>
    (await world.tp().purchaseOrder.findFirstOrThrow({ where: { id } })).status;

  const stockOf = async (itemId: string) => {
    const rows = await world.tp().inventoryStock.findMany({
      where: { catalog_item_id: itemId },
    });
    return {
      onHand: rows.reduce((sum, r) => sum + Number(r.quantity_on_hand), 0),
      reserved: rows.reduce((sum, r) => sum + Number(r.quantity_reserved), 0),
    };
  };

  /** A sent order of one article, received in one web receipt. */
  const received = async (quantity = 4, ordered = 4) => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: ordered, unitCost: 10 },
    ]);
    await receive(order.id, [{ itemId: order.itemIds[0], quantity }], {
      deliveryNoteNumber: 'LS-1',
    });
    const [receipt] = await receiptsOf(order.id);
    return { part, order, lineId: order.itemIds[0], receipt };
  };

  const expectBlocked = async (
    orderId: string,
    receiptId: string,
    code: string,
  ) => {
    const listed = (await receiptsOf(orderId)).find((r) => r.id === receiptId);
    expect(listed?.reversal_block).toBe(code);
    const response = await reverse(orderId, receiptId).expect(409);
    expect(response.body.code).toBe(code);
  };

  it('books stock, received quantity and status back in one step and records who, why and how much', async () => {
    const { part, order, lineId, receipt } = await received();
    expect(await statusOf(order.id)).toBe('COMPLETED');
    expect(receipt.reversal_block).toBeNull();

    await reverse(order.id, receipt.id, 'Falsche Menge').expect(204);

    expect((await stockOf(part.id)).onHand).toBe(0);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(0);
    expect(await statusOf(order.id)).toBe('SENT');
    const rows = await world.tp().inventoryTransaction.findMany({
      where: { item_id: part.id },
      orderBy: { seq: 'asc' },
    });
    expect(rows.map((r) => r.quantity.toString())).toEqual(['4', '-4']);
    expect(rows[1].reversal_of_transaction_id).toBe(rows[0].id);
    expect(rows[1].cost_basis?.toString()).toBe('10');

    const [listed] = await receiptsOf(order.id);
    expect(listed.reversed.reason).toBe('Falsche Menge');
    expect(listed.reversal_block).toBe('PURCHASE_RECEIPT_ALREADY_REVERSED');
    const event = (await historyOf(order.id)).find(
      (e) => e.type === 'GOODS_RECEIPT_REVERSED',
    );
    expect(event).toMatchObject({ to: '-4', reason: 'Falsche Menge' });
    expect(event?.actor?.userId).toBeTruthy();

    const second = await reverse(order.id, receipt.id).expect(409);
    expect(second.body.code).toBe('PURCHASE_RECEIPT_ALREADY_REVERSED');
    expect((await stockOf(part.id)).onHand).toBe(0);
    // The line can be received again.
    await receive(order.id, [{ itemId: lineId, quantity: 4 }]);
  });

  it('unstages the job tote and reopens the reservation of a reserved line', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2 },
    ]);
    const { reservation, tote } = await seedReservedLine(world, {
      partId: part.id,
      sku: part.sku,
      orderItemId: order.itemIds[0],
      quantity: 2,
    });
    await receive(order.id, [{ itemId: order.itemIds[0], quantity: 2 }]);
    const [receipt] = await receiptsOf(order.id);

    await reverse(order.id, receipt.id).expect(204);

    const after = await world.tp().partsReservation.findFirstOrThrow({
      where: { id: reservation.id },
      include: { workshop_task_line_item: true },
    });
    expect(after.status).toBe('ORDERED');
    expect(Number(after.quantity_received)).toBe(0);
    expect(Number(after.quantity_staged)).toBe(0);
    expect(after.workshop_task_line_item.part_execution_status).toBe(
      'PENDING_PICK',
    );
    const toteStock = await world.tp().inventoryStock.findFirstOrThrow({
      where: { location_id: tote.id },
    });
    expect(Number(toteStock.quantity_on_hand)).toBe(0);
  });

  it('releases the held stock and merges the split slice back when no tote was free', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 3 },
    ]);
    const { reservation, tote } = await seedReservedLine(world, {
      partId: part.id,
      sku: part.sku,
      orderItemId: order.itemIds[0],
      quantity: 3,
    });
    await world.tp().workshopOrder.updateMany({
      where: { staging_location_id: tote.id },
      data: { staging_location_id: null },
    });
    await world.tp().storageLocation.updateMany({
      where: { type: 'staging_tote' },
      data: { deletedAt: new Date() },
    });
    await receive(order.id, [{ itemId: order.itemIds[0], quantity: 3 }]);
    expect(await stockOf(part.id)).toEqual({ onHand: 3, reserved: 3 });
    const [receipt] = await receiptsOf(order.id);

    await reverse(order.id, receipt.id).expect(204);

    expect(await stockOf(part.id)).toEqual({ onHand: 0, reserved: 0 });
    const slices = await world.tp().partsReservation.findMany({
      where: {
        workshop_task_line_item_id: reservation.workshop_task_line_item_id,
      },
    });
    const origin = slices.find((s) => s.id === reservation.id);
    const slice = slices.find((s) => s.id !== reservation.id);
    expect(Number(origin?.quantity)).toBe(3);
    expect(origin?.detached_at).toBeNull();
    expect(origin?.status).toBe('ORDERED');
    expect(slice?.status).toBe('CANCELLED');
  });

  it('takes an accepted over-delivery back with the receipt', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 2 },
    ]);
    await receive(order.id, [
      { itemId: order.itemIds[0], quantity: 5, overDelivery: 'ACCEPT' },
    ]);
    const [receipt] = await receiptsOf(order.id);

    await reverse(order.id, receipt.id).expect(204);

    const line = await lineOf(order.itemIds[0]);
    expect(Number(line.quantity)).toBe(2);
    expect(Number(line.quantity_over_accepted)).toBe(0);
    expect(Number(line.quantity_received)).toBe(0);
  });

  it('AUT-4880: a reversed receipt is no delivery on the supplier bill any more', async () => {
    const { order, lineId, receipt } = await received(4, 10);
    await reverse(order.id, receipt.id).expect(204);
    await receive(order.id, [{ itemId: lineId, quantity: 3 }], {
      deliveryNoteNumber: 'LS-2',
    });
    const { vendor_id: vendorId } = await world
      .tp()
      .purchaseOrder.findFirstOrThrow({ where: { id: order.id } });

    const unbilled = await api()
      .get(`/api/vendors/${vendorId}/unbilled-receipts`)
      .query({ purchaseOrderId: order.id })
      .set(auth())
      .expect(200);

    expect(unbilled.body).toEqual([
      expect.objectContaining({
        quantityReceived: 3,
        deliveries: [
          expect.objectContaining({ deliveryNoteNumber: 'LS-2', quantity: 3 }),
        ],
      }),
    ]);
  });

  it('AUT-3292: 5 of 4 for a job fill the tote and free stock, stay unbilled and are taken back together', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 4 },
    ]);
    const { reservation, tote } = await seedReservedLine(world, {
      partId: part.id,
      sku: part.sku,
      orderItemId: order.itemIds[0],
      quantity: 4,
    });

    await receive(order.id, [
      { itemId: order.itemIds[0], quantity: 5, overDelivery: 'ACCEPT' },
    ]);

    expect(await stockOf(part.id)).toEqual({ onHand: 5, reserved: 0 });
    const inTote = await world.tp().inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: part.id, location_id: tote.id },
    });
    expect(Number(inTote.quantity_on_hand)).toBe(4);
    const line = await lineOf(order.itemIds[0]);
    expect(Number(line.quantity_received)).toBe(5);
    expect(Number(line.quantity_over_accepted)).toBe(1);
    const vendorId = (
      await world.tp().purchaseOrder.findFirstOrThrow({
        where: { id: order.id },
      })
    ).vendor_id;
    const unbilled = await api()
      .get(`/api/vendors/${vendorId}/unbilled-receipts`)
      .query({ purchaseOrderId: order.id })
      .set(auth())
      .expect(200);
    expect(unbilled.body).toEqual([
      expect.objectContaining({ quantityPending: 5 }),
    ]);
    const [receipt] = await receiptsOf(order.id);

    await reverse(order.id, receipt.id).expect(204);

    expect((await stockOf(part.id)).onHand).toBe(0);
    const reversed = await lineOf(order.itemIds[0]);
    expect(Number(reversed.quantity)).toBe(4);
    expect(Number(reversed.quantity_received)).toBe(0);
    const reopened = await world.tp().partsReservation.findFirstOrThrow({
      where: { id: reservation.id },
    });
    expect(Number(reopened.quantity_received)).toBe(0);
  });

  it('keeps a line whose receipt was reversed: it cannot be deleted', async () => {
    const first = await seedArticle(world);
    const second = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: first.id, quantity: 2, unitCost: 10 },
      { itemId: second.id, quantity: 2, unitCost: 10 },
    ]);
    await receive(order.id, [{ itemId: order.itemIds[0], quantity: 2 }]);
    const [receipt] = await receiptsOf(order.id);
    await reverse(order.id, receipt.id).expect(204);

    const response = await api()
      .delete(`/api/purchase-orders/${order.id}/items/${order.itemIds[0]}`)
      .set(auth())
      .expect(409);

    expect(response.body.code).toBe('PURCHASE_ORDER_ITEM_HAS_RECEIPTS');
    expect(Number((await lineOf(order.itemIds[0])).quantity_received)).toBe(0);
    expect((await receiptsOf(order.id))[0].lines).toHaveLength(1);
  });

  it('is locked once the goods are billed', async () => {
    const { part, order, lineId, receipt } = await received();
    await world.tp().purchaseOrderItem.updateMany({
      where: { id: lineId },
      data: { quantity_invoiced: 1 },
    });

    await expectBlocked(
      order.id,
      receipt.id,
      'PURCHASE_RECEIPT_REVERSAL_INVOICED',
    );
    expect((await stockOf(part.id)).onHand).toBe(4);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(4);
  });

  it('is locked once some of the goods are used up', async () => {
    const { part, order, receipt } = await received();
    await world.tp().inventoryStock.updateMany({
      where: { catalog_item_id: part.id },
      data: { quantity_on_hand: 3 },
    });

    await expectBlocked(
      order.id,
      receipt.id,
      'PURCHASE_RECEIPT_REVERSAL_CONSUMED',
    );
    expect((await stockOf(part.id)).onHand).toBe(3);
    expect((await receiptsOf(order.id))[0].reversed).toBeNull();
  });

  it('is locked for a receipt without a link to its stock booking', async () => {
    const { order, receipt } = await received();
    await world.tp().purchaseReceiptLine.updateMany({
      where: { receipt_id: receipt.id },
      data: { ledger_transaction_id: null },
    });

    await expectBlocked(
      order.id,
      receipt.id,
      'PURCHASE_RECEIPT_REVERSAL_UNLINKED',
    );
  });

  it('corrects delivery note, date and note and logs old and new value', async () => {
    const { order, receipt } = await received();
    const url = `/api/purchase-orders/${order.id}/receipts/${receipt.id}`;
    const yesterday = new Date(Date.parse(receipt.received_on) - 86_400_000)
      .toISOString()
      .slice(0, 10);

    await api()
      .patch(url)
      .set(auth())
      .send({
        deliveryNoteNumber: 'LS-2',
        receivedOn: yesterday,
        note: 'Karton beschädigt',
      })
      .expect(204);

    const [listed] = await receiptsOf(order.id);
    expect(listed).toMatchObject({
      delivery_note_number: 'LS-2',
      received_on: yesterday,
      note: 'Karton beschädigt',
    });
    const history = await historyOf(order.id);
    expect(
      history.find((e) => e.type === 'RECEIPT_DELIVERY_NOTE_CORRECTED'),
    ).toMatchObject({ from: 'LS-1', to: 'LS-2' });
    expect(
      history.find((e) => e.type === 'RECEIPT_DATE_CORRECTED'),
    ).toMatchObject({ from: receipt.received_on, to: yesterday });
    expect(
      history.find((e) => e.type === 'RECEIPT_NOTE_CORRECTED'),
    ).toMatchObject({ from: null, to: 'Karton beschädigt' });

    const future = new Date(Date.parse(receipt.received_on) + 3 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const refused = await api()
      .patch(url)
      .set(auth())
      .send({ receivedOn: future })
      .expect(400);
    expect(refused.body.code).toBe('PURCHASE_RECEIPT_DATE_IN_FUTURE');
  });

  it('refuses a correction of a reversed receipt and a reversal without reason', async () => {
    const { order, receipt } = await received();
    await reverse(order.id, receipt.id, '   ').expect(400);
    await reverse(order.id, receipt.id).expect(204);

    const response = await api()
      .patch(`/api/purchase-orders/${order.id}/receipts/${receipt.id}`)
      .set(auth())
      .send({ note: 'x' })
      .expect(409);
    expect(response.body.code).toBe('PURCHASE_RECEIPT_ALREADY_REVERSED');
  });

  it('does not reach a receipt of another tenant', async () => {
    const { order, receipt } = await received();
    const foreign = createTestAuthToken(app.get(AuthService), other);
    const url = `/api/purchase-orders/${order.id}/receipts/${receipt.id}`;

    await api()
      .post(`${url}/reverse`)
      .set('Authorization', `Bearer ${foreign}`)
      .send({ reason: 'x' })
      .expect(404);
    await api()
      .patch(url)
      .set('Authorization', `Bearer ${foreign}`)
      .send({ note: 'x' })
      .expect(404);
  });

  const costsOf = async (itemId: string) =>
    (
      await world.tp().inventoryTransaction.findMany({
        where: { item_id: itemId },
        orderBy: { seq: 'asc' },
      })
    ).map((row) => row.cost_basis?.toString() ?? null);

  const patchCost = (orderId: string, lineId: string, unitCost: number) =>
    api()
      .patch(`/api/purchase-orders/${orderId}/items/${lineId}`)
      .set(auth())
      .send({ unitCost });

  it('AUT-3291: books a later delivery at its own price and keeps the earlier one', async () => {
    const { part, order, lineId } = await received(4, 10);

    await receive(order.id, [{ itemId: lineId, quantity: 6, unitCost: 12.5 }]);

    expect(await costsOf(part.id)).toEqual(['10', '12.5']);
    expect((await lineOf(lineId)).unit_cost?.toString()).toBe('10');
    const event = (await historyOf(order.id)).find(
      (e) => e.type === 'DELIVERY_PRICE_CHANGED',
    );
    expect(event).toMatchObject({ from: '10', to: '12.5', itemId: lineId });
    await patchCost(order.id, lineId, 11).expect(409);
  });

  it('AUT-3291: adds a missing price with a later delivery or on the line', async () => {
    const part = await seedArticle(world);
    const other = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 10 },
      { itemId: other.id, quantity: 10 },
    ]);
    const [first, second] = order.itemIds;
    // The shared fixture prices every line: take the price away.
    await world.tp().purchaseOrderItem.updateMany({
      where: { purchase_order_id: order.id },
      data: { unit_cost: null },
    });
    await receive(order.id, [
      { itemId: first, quantity: 4 },
      { itemId: second, quantity: 4 },
    ]);

    await receive(order.id, [{ itemId: first, quantity: 2, unitCost: 7 }]);
    await patchCost(order.id, second, 8).expect(200);

    expect((await lineOf(first)).unit_cost?.toString()).toBe('7');
    expect((await lineOf(second)).unit_cost?.toString()).toBe('8');
    expect(await costsOf(part.id)).toEqual([null, '7']);
    const changes = (await historyOf(order.id)).filter(
      (e) => e.type === 'PRICE_CHANGED',
    );
    // The setup's own price removal is in the history too (to: null).
    expect(changes.flatMap((e) => e.to ?? []).sort()).toEqual(['7', '8']);
    await patchCost(order.id, second, 9).expect(409);
  });

  it('AUT-3291: averages the job tote cost and restores it on reversal', async () => {
    const part = await seedArticle(world);
    const order = await seedPurchaseOrder(world, [
      { itemId: part.id, quantity: 10, unitCost: 10 },
    ]);
    const { reservation } = await seedReservedLine(world, {
      partId: part.id,
      sku: part.sku,
      orderItemId: order.itemIds[0],
      quantity: 10,
    });
    const toteCost = async () =>
      (
        await world.tp().partsReservation.findFirstOrThrow({
          where: { id: reservation.id },
        })
      ).tote_cost_basis?.toString();
    const lineId = order.itemIds[0];
    await receive(order.id, [{ itemId: lineId, quantity: 4 }]);
    await receive(order.id, [{ itemId: lineId, quantity: 6, unitCost: 12 }]);
    expect(await toteCost()).toBe('11.2');

    const receipts = await receiptsOf(order.id);
    await reverse(order.id, receipts[1].id).expect(204);

    expect(await toteCost()).toBe('10');
    expect(await costsOf(part.id)).toEqual(['10', '12', '12']);
  });

  it('AUT-3291: refuses a negative, too precise or too large delivery price', async () => {
    const { order, lineId } = await received(4, 10);
    for (const unitCost of [-1, 1.234, 100000]) {
      await api()
        .post(`/api/purchase-orders/${order.id}/receive`)
        .set(auth())
        .send({ items: [{ itemId: lineId, quantity: 1, unitCost }] })
        .expect(400);
    }
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(4);
  });

  it('AUT-3291: refuses a delivery price from a role that cannot receive goods', async () => {
    const { order, lineId } = await received(4, 10);
    const tech = await createSiteMemberBearer(
      prisma,
      app.get(AuthService),
      world.tenant,
      'TECH',
      world.siteId,
    );

    await api()
      .post(`/api/purchase-orders/${order.id}/receive`)
      .set({ Authorization: tech })
      .send({ items: [{ itemId: lineId, quantity: 1, unitCost: 12 }] })
      .expect(403);
    expect(Number((await lineOf(lineId)).quantity_received)).toBe(4);
  });
});
