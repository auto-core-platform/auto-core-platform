import { TenantMemberRole } from '@prisma/client';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';
import { saleRequests } from './helpers/vehicle-sale-requests.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { createRoleBearer } from './helpers/role-session.js';
import { seedTestEmployee } from './tenant-test-utils.js';

/** AUT-4551: accessories from the parts store on a vehicle sale, fitted through one internal order. */
describe('Vehicle sale accessories and internal order (e2e)', () => {
  const suite = useVehicleStockSuite();
  const bearers: Record<string, string> = {};
  let cars = 0;
  let parts = 0;
  let siteId = '';
  let binId = '';
  let toteId = '';
  /** The employee of the suite's owner. */
  let ownerEmployeeId = '';

  beforeAll(async () => {
    const { basePrisma, prisma, tenantId } = suite;
    const owner = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
    siteId = owner.active_site_id as string;
    ownerEmployeeId = (
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Eva Berger',
        role: 'SERVICE_ADVISOR',
        userId: owner.id,
      })
    ).id;
    binId = (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'BIN-4551',
          name: 'Accessory shelf',
          type: 'bin',
        },
      })
    ).id;
    toteId = (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'TOTE-4551',
          name: 'Job tote',
          type: 'staging_tote',
        },
      })
    ).id;
    for (const role of ['ACCOUNTING', 'TECH', 'SALES'] as const) {
      bearers[role] = `Bearer ${await createRoleBearer(
        suite.app,
        basePrisma,
        {
          tenantId,
          firebaseUid: owner.firebaseUid ?? '',
          email: owner.email,
          role: TenantMemberRole.OWNER,
        },
        siteId,
        role,
      )}`;
    }
  });

  const call = saleRequests(suite);

  type Line = {
    id: string;
    line_type: string;
    catalog_item_id: string | null;
    internal_order: { id: string; order_number: string; open: boolean } | null;
  };
  type Sale = {
    sale_price: string;
    lines: Line[];
    open_internal_order: { id: string; order_number: string } | null;
    vehicle: { stock_status: string };
    cost_basis_preview?: string;
  };

  async function draftSale(role?: 'NEW' | 'DEMO') {
    cars += 1;
    const { received } = await suite.createAndReceive({
      vin: vin(`AC${200 + cars}`),
      sellerType: 'VENDOR',
      price: 12000,
      extra: { tax_basis: 'VAT_SHOWN' },
    });
    const vehicleId = received.vehicle_id as string;
    if (role) {
      await suite.prisma.vehicle.updateMany({
        where: { id: vehicleId, tenant_id: suite.tenantId },
        data: { inventory_role: role },
      });
    }
    const created = await call('post', '/api/vehicle-sales', {
      vehicle_id: vehicleId,
      customer_id: suite.buyerId,
      sale_price: 30000,
    }).expect(201);
    return { saleId: created.body.id as string, vehicleId };
  }

  async function stockedPart(onHand: number) {
    parts += 1;
    const item = await suite.prisma.catalogItem.create({
      data: {
        tenant_id: suite.tenantId,
        sku: `ACC-${parts}`,
        name: `Towbar ${parts}`,
        retail_price: 500,
        cost_price: 300,
      },
    });
    await suite.prisma.inventoryStock.create({
      data: {
        tenant_id: suite.tenantId,
        site_id: siteId,
        catalog_item_id: item.id,
        location_id: binId,
        quantity_on_hand: onHand,
      },
    });
    await suite.prisma.inventoryValuation.create({
      data: {
        tenant_id: suite.tenantId,
        legal_entity_id: suite.legalEntityId,
        catalog_item_id: item.id,
        average_unit_cost: 300,
        valued_quantity: onHand,
      },
    });
    return item;
  }

  const read = async (saleId: string) =>
    (await call('get', `/api/vehicle-sales/${saleId}`).expect(200))
      .body as Sale;

  const addLine = async (saleId: string, body: object) =>
    (await call('post', `/api/vehicle-sales/${saleId}/lines`, body).expect(201))
      .body as Sale;

  const addAccessory = (saleId: string, itemId: string, quantity = 1) =>
    addLine(saleId, {
      line_type: 'ACCESSORY',
      description: 'Towbar',
      catalog_item_id: itemId,
      quantity,
      unit_price_gross: 600,
    });

  const addFitting = (saleId: string) =>
    addLine(saleId, {
      line_type: 'FITTING',
      description: 'Fit towbar',
      unit_price_gross: 120,
    });

  const createOrder = async (saleId: string) =>
    (
      await call('post', `/api/vehicle-sales/${saleId}/internal-order`, {
        task_title: 'Accessories',
      }).expect((res) => {
        if (res.status !== 201) throw new Error(JSON.stringify(res.body));
      })
    ).body as Sale;

  const reserved = async (itemId: string) => {
    const stock = await suite.prisma.inventoryStock.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, catalog_item_id: itemId },
    });
    return {
      reserved: Number(stock.quantity_reserved),
      free: Number(stock.quantity_on_hand) - Number(stock.quantity_reserved),
    };
  };

  const orderLines = (orderId: string) =>
    suite.prisma.workshopTaskLineItem.findMany({
      where: {
        tenant_id: suite.tenantId,
        workshop_task: { workshop_order_id: orderId },
      },
      orderBy: { createdAt: 'asc' },
    });

  it('offers articles with their free stock and the gross sales price', async () => {
    const { saleId } = await draftSale();
    const item = await stockedPart(2);
    const { body } = await call(
      'get',
      `/api/vehicle-sales/${saleId}/accessories?search=${item.sku}`,
    ).expect(200);
    expect(body).toEqual([
      expect.objectContaining({
        catalog_item_id: item.id,
        sku: item.sku,
        free_stock: '2',
        // 500.00 net and the site's 20 %.
        unit_price_gross: '600.00',
      }),
    ]);
  });

  it('case 21: a new car gets one internal order that reserves 1 of 2 free pieces', async () => {
    const { saleId, vehicleId } = await draftSale('NEW');
    const item = await stockedPart(2);
    await addAccessory(saleId, item.id);
    await addFitting(saleId);
    await addLine(saleId, {
      line_type: 'ACCESSORY',
      description: 'Free-text mats',
      unit_price_gross: 80,
    });

    const sale = await createOrder(saleId);

    expect(sale.vehicle.stock_status).toBe('IN_PREP');
    expect(sale.open_internal_order).not.toBeNull();
    const orderId = sale.open_internal_order!.id;
    expect(sale.lines.map((line) => line.internal_order?.id ?? null)).toEqual([
      null,
      orderId,
      orderId,
      null,
    ]);
    expect(await reserved(item.id)).toEqual({ reserved: 1, free: 1 });
    expect((await orderLines(orderId)).map((line) => line.type)).toEqual([
      'PART',
      'LABOR',
    ]);
    const orders = await suite.prisma.workshopOrder.findMany({
      where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
      select: { service_advisor_id: true },
    });
    // AUT-4906: who creates the order is its service adviser.
    expect(orders).toEqual([{ service_advisor_id: ownerEmployeeId }]);
  });

  it('adds later positions to the open order and refuses a second run with nothing to add', async () => {
    const { saleId, vehicleId } = await draftSale('DEMO');
    const item = await stockedPart(3);
    await addAccessory(saleId, item.id);
    const first = await createOrder(saleId);
    const nothing = await call(
      'post',
      `/api/vehicle-sales/${saleId}/internal-order`,
      { task_title: 'Accessories' },
    ).expect(422);
    expect(nothing.body.code).toBe('VEHICLE_SALE_INTERNAL_ORDER_NOTHING');

    await addFitting(saleId);
    const second = await createOrder(saleId);

    expect(second.open_internal_order?.id).toBe(first.open_internal_order?.id);
    expect(
      await suite.prisma.workshopOrder.count({
        where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
      }),
    ).toBe(1);
    expect(await orderLines(second.open_internal_order!.id)).toHaveLength(2);
  });

  it('case 22: with the order open the draft and prices are editable and the invoice is refused', async () => {
    const { saleId } = await draftSale();
    const item = await stockedPart(1);
    const added = await addAccessory(saleId, item.id);
    await createOrder(saleId);

    await call('patch', `/api/vehicle-sales/${saleId}`, {
      customer_id: suite.buyerId,
    }).expect(200);
    const lineId = added.lines[1].id;
    await call('patch', `/api/vehicle-sales/${saleId}/lines/${lineId}`, {
      unit_price_gross: 650,
    }).expect(200);
    const quantity = await call(
      'patch',
      `/api/vehicle-sales/${saleId}/lines/${lineId}`,
      { quantity: 2 },
    ).expect(422);
    expect(quantity.body.code).toBe('VEHICLE_SALE_LINE_IN_INTERNAL_ORDER');
    await call('post', `/api/vehicle-sales/${saleId}/finalize`).expect(409);
  });

  it('part and labour cost reach the car once when the order is completed', async () => {
    const { saleId, vehicleId } = await draftSale();
    const item = await stockedPart(1);
    await addAccessory(saleId, item.id);
    await addFitting(saleId);
    const orderId = (await createOrder(saleId)).open_internal_order!.id;
    const lines = await orderLines(orderId);
    await suite.prisma.workshopTaskLineItem.updateMany({
      where: { id: lines[1].id, tenant_id: suite.tenantId },
      data: { internal_cost_rate: 50 },
    });
    await call('post', `/api/workshop/orders/${orderId}/pick-parts`, {
      destinationLocationId: toteId,
      items: [
        {
          workshopTaskLineItemId: lines[0].id,
          quantity: 1,
          sourceLocationId: binId,
        },
      ],
    }).expect((res) => {
      if (res.status >= 300) throw new Error(JSON.stringify(res.body));
    });
    const reservation = await suite.prisma.partsReservation.findFirstOrThrow({
      where: {
        tenant_id: suite.tenantId,
        workshop_task_line_item_id: lines[0].id,
        status: 'STAGED',
      },
    });
    await call('post', `/api/parts-reservations/${reservation.id}/consume`, {
      quantity: 1,
    }).expect((res) => {
      if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    });
    const task = await suite.prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, workshop_order_id: orderId },
    });

    await call('patch', `/api/workshop/orders/${orderId}/tasks/${task.id}`, {
      status: 'DONE',
    }).expect((res) => {
      if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    });

    const costs = await suite.prisma.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleId,
        entry_type: 'WORKSHOP_COST',
      },
    });
    // One piece at 300.00 and one hour at 50.00.
    expect(costs.map((entry) => Number(entry.amount))).toEqual([350]);
    const sale = await read(saleId);
    expect(sale.open_internal_order).toBeNull();
    expect(sale.lines[1].internal_order?.open).toBe(false);
    // Removing a position after completion asks nothing and leaves the cost on the car.
    await call(
      'delete',
      `/api/vehicle-sales/${saleId}/lines/${sale.lines[1].id}`,
    ).expect(200);
  });

  it('asks what happens to the order before removing a position, and releases the stock on remove', async () => {
    const { saleId } = await draftSale();
    const removed = await stockedPart(1);
    const kept = await stockedPart(1);
    await addAccessory(saleId, removed.id);
    const added = await addAccessory(saleId, kept.id);
    const orderId = (await createOrder(saleId)).open_internal_order!.id;
    const url = (lineId: string) =>
      `/api/vehicle-sales/${saleId}/lines/${lineId}`;

    const asked = await call('delete', url(added.lines[1].id)).expect(409);
    expect(asked.body.code).toBe(
      'VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED',
    );
    await call(
      'delete',
      `${url(added.lines[1].id)}?internal_order=remove`,
    ).expect(200);
    await call(
      'delete',
      `${url(added.lines[2].id)}?internal_order=keep`,
    ).expect(200);

    expect(await reserved(removed.id)).toEqual({ reserved: 0, free: 1 });
    expect(await reserved(kept.id)).toEqual({ reserved: 1, free: 0 });
    const statuses = (await orderLines(orderId)).map(
      (line) => line.part_execution_status,
    );
    expect(statuses).toEqual(['CANCELLED', 'PENDING_PICK']);
  });

  it('cancelling the sale asks the same and removes the positions from the order', async () => {
    const { saleId } = await draftSale();
    const item = await stockedPart(1);
    await addAccessory(saleId, item.id);
    await createOrder(saleId);

    const asked = await call('post', `/api/vehicle-sales/${saleId}/cancel`, {
      reason: 'Buyer withdrew',
    }).expect(409);
    expect(asked.body.code).toBe(
      'VEHICLE_SALE_INTERNAL_ORDER_DECISION_REQUIRED',
    );
    expect(await reserved(item.id)).toEqual({ reserved: 1, free: 0 });

    await call('post', `/api/vehicle-sales/${saleId}/cancel`, {
      reason: 'Buyer withdrew',
      internal_order_resolution: 'remove',
    }).expect(201);
    expect(await reserved(item.id)).toEqual({ reserved: 0, free: 1 });
  });

  it.each(['removing the position', 'cancelling the sale'])(
    '%s waits for work on the internal order without holding the site',
    async (change) => {
      const { saleId } = await draftSale();
      const item = await stockedPart(1);
      const added = await addAccessory(saleId, item.id);
      const order = (await createOrder(saleId)).open_internal_order!;
      const url = `/api/vehicle-sales/${saleId}`;

      const response = await sendWhileWorkHoldsTask(
        {
          prisma: suite.basePrisma,
          tenantPrisma: suite.prisma,
          tenantId: suite.tenantId,
          workshopOrderId: order.id,
        },
        () =>
          change === 'cancelling the sale'
            ? call('post', `${url}/cancel`, {
                reason: 'Buyer withdrew',
                internal_order_resolution: 'remove',
              })
            : call(
                'delete',
                `${url}/lines/${added.lines[1].id}?internal_order=remove`,
              ),
      );

      expect([200, 201]).toContain(response.status);
      expect(await reserved(item.id)).toEqual({ reserved: 0, free: 1 });
    },
    30_000,
  );

  it('lets sales create the order and nobody without the sale right', async () => {
    const { saleId } = await draftSale();
    const item = await stockedPart(1);
    await addAccessory(saleId, item.id);
    const url = `/api/vehicle-sales/${saleId}`;
    for (const role of ['ACCOUNTING', 'TECH']) {
      await call('get', `${url}/accessories`, undefined, bearers[role]).expect(
        403,
      );
      await call(
        'post',
        `${url}/internal-order`,
        { task_title: 'Accessories' },
        bearers[role],
      ).expect(403);
    }
    await call(
      'post',
      `${url}/internal-order`,
      { task_title: 'Accessories' },
      bearers.SALES,
    ).expect(201);
  });

  it('hides the accessories and the order of another tenant', async () => {
    const { saleId } = await draftSale();
    const other = `Bearer ${suite.otherAuthToken}`;
    await call(
      'get',
      `/api/vehicle-sales/${saleId}/accessories`,
      undefined,
      other,
    ).expect(404);
    await call(
      'post',
      `/api/vehicle-sales/${saleId}/internal-order`,
      { task_title: 'Accessories' },
      other,
    ).expect(404);
  });
});
