import request from 'supertest';
import {
  orderCells,
  partCells,
  taskCells,
} from '../src/import/open-workshop-order-import.fixture.js';
import { setupOpenOrderImportSuite } from './helpers/open-order-import-suite.js';

describe('Parts issued before the cutover, used in ACP (AUT-631, e2e)', () => {
  const { suite, orders, tasks, lines, tenant, run, loadOrder, seedStock } =
    setupOpenOrderImportSuite('aut631-parts');

  const api = (method: 'get' | 'post' | 'patch', path: string, body?: object) =>
    request(suite.app.getHttpServer())
      [method](`/api/workshop/orders/${path}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send(body);

  /** The three files of an order with one part line of 4, `issued` of them before the cutover. */
  async function importFiles(issued: string, options = {}) {
    await run(orders, [orderCells({ expected_net_total: '40.00' })], options);
    await run(tasks, [taskCells()], options);
    const { planned } = await run(
      lines,
      [
        partCells({
          stock_state: 'ISSUED_BEFORE_CUTOVER',
          issued_quantity: issued,
        }),
      ],
      options,
    );
    return planned[0].warnings;
  }
  const importAgain = (issued: string) =>
    importFiles(issued, { open_order_reimport_cancelled: true });

  /** The imported order, with 3 pieces of its part counted into the bin. */
  async function seed(issued: string) {
    await importFiles(issued);
    const stocked = await loadOrder('O001');
    return controls(await seedStock(stocked, 3));
  }

  /** What a user can do with the line of the order that has the old number now. */
  async function controls({
    bin,
    tote,
  }: Awaited<ReturnType<typeof seedStock>>) {
    const order = await loadOrder('O001');
    const [task] = order.tasks;
    const [line] = task.line_items;
    const linePath = `${order.id}/tasks/${task.id}/line-items/${line.id}`;
    const cancel = (issuedReturns?: object[]) =>
      api('post', `${order.id}/cancel`, { reason: 'DUPLICATE', issuedReturns });
    return {
      line,
      bin,
      tote,
      cancel,
      cancelOrder: async (issuedReturns?: object[]) =>
        expect((await cancel(issuedReturns)).status).toBeLessThan(300),
      /** Names every issued part for the cancellation: back into a bin, or it stays issued. */
      async issuedReturns(
        choice: { locationId: string } | { staysIssued: true },
      ) {
        const { body } = await api('get', `${order.id}/cancel-preview`);
        return (
          body.issuedParts as { reservationId: string; quantity: number }[]
        ).map(({ reservationId, quantity }) => ({
          reservationId,
          quantity,
          ...choice,
        }));
      },
      undo: (returnLocationId?: string) =>
        api('post', `${linePath}/undo-issue`, { returnLocationId }),
      reduce: (issuedQuantity: number, quantity: number) =>
        api('post', `${linePath}/reduce-issued`, {
          quantity,
          issuedQuantity,
          returnLocationId: bin.id,
        }),
      issue: () => api('post', `${linePath}/issue`),
      pick: (quantity: number) =>
        api('post', `${order.id}/pick-parts`, {
          destinationLocationId: tote.id,
          items: [{ workshopTaskLineItemId: line.id, quantity }],
        }),
      async replaceLines(quantity: number | null) {
        const current = await suite.prisma.workshopTask.findFirstOrThrow({
          where: { ...tenant(), id: task.id },
        });
        return api('patch', `${order.id}/tasks/${task.id}/line-items`, {
          expectedLineItemsVersion: current.line_items_version,
          items:
            quantity === null
              ? []
              : [
                  {
                    id: line.id,
                    type: 'PART',
                    itemNo: line.item_no,
                    description: line.description,
                    catalogItemId: line.catalog_item_id,
                    qty: quantity,
                    unitPrice: 10,
                  },
                ],
        });
      },
      async state() {
        const stock = await suite.prisma.inventoryStock.findMany({
          where: { ...tenant(), location_id: bin.id },
        });
        const ledger = await suite.prisma.inventoryTransaction.findMany({
          where: tenant(),
          orderBy: { createdAt: 'asc' },
        });
        const [now] = (await loadOrder('O001')).tasks[0].line_items;
        return {
          onHand: stock.map((row) => row.quantity_on_hand.toNumber()),
          ledger: ledger.map((row) => [row.type, row.quantity.toNumber()]),
          line: now?.part_execution_status ?? null,
        };
      },
    };
  }

  it('undo needs a bin and receives exactly the issued quantity there, once, with audit', async () => {
    const part = await seed('4.000');
    const before = await part.state();
    expect(before).toEqual({ onHand: [3], ledger: [], line: 'CONSUMED' });
    for (const [bin, code] of [
      [undefined, 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED'],
      [part.tote.id, 'PARTS_RETURN_LOCATION_UNAVAILABLE'],
    ] as const) {
      const response = await part.undo(bin).expect(422);
      expect(response.body.code).toBe(code);
      expect(await part.state()).toEqual(before);
    }

    await part.undo(part.bin.id).expect(200);
    const after = {
      onHand: [7],
      ledger: [['ADJUSTMENT', 4]],
      line: 'PENDING_PICK',
    };
    expect(await part.state()).toEqual(after);
    expect((await part.undo(part.bin.id).expect(409)).body.code).toBe(
      'WORKSHOP_PART_NOT_ISSUED',
    );
    expect(await part.state()).toEqual(after);

    const audits = await suite.prisma.auditLog.findMany({
      where: { ...tenant(), entity_id: part.line.id },
    });
    expect(audits.map((row) => row.after)).toContainEqual(
      expect.objectContaining({
        returned: 4,
        return_location_id: part.bin.id,
      }),
    );
  });

  it('values the returned part at the average purchase price of the stock', async () => {
    const part = await seed('4.000');
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { ...tenant(), id: part.bin.site_id },
    });
    await suite.prisma.inventoryValuation.create({
      data: {
        ...tenant(),
        legal_entity_id: site.legal_entity_id,
        catalog_item_id: part.line.catalog_item_id!,
        average_unit_cost: 4.25,
        valued_quantity: 3,
      },
    });
    await part.undo(part.bin.id).expect(200);
    const [booking] = await suite.prisma.inventoryTransaction.findMany({
      where: tenant(),
    });
    expect(booking).toMatchObject({ reason: 'OTHER', value_source: 'AVG' });
    expect(booking.cost_basis?.toNumber()).toBe(4.25);
    const valuation = await suite.prisma.inventoryValuation.findFirstOrThrow({
      where: tenant(),
    });
    expect(valuation.valued_quantity.toNumber()).toBe(7);
    expect(valuation.average_unit_cost?.toNumber()).toBe(4.25);
  });

  it('does not issue a returned part again when the cancelled order is imported again', async () => {
    const part = await seed('4.000');
    await part.undo(part.bin.id).expect(200);
    for (const round of [1, 2]) {
      await (await controls(part)).cancelOrder();
      expect([round, await importAgain('4.000')]).toEqual([
        round,
        [
          expect.objectContaining({
            code: 'IMPORT_ORDER_LINE_ALREADY_RETURNED',
            params: { quantity: '4', unit: 'pcs' },
          }),
        ],
      ]);
      const fresh = await controls(part);
      expect((await fresh.undo(part.bin.id).expect(409)).body.code).toBe(
        'WORKSHOP_PART_NOT_ISSUED',
      );
      expect(await fresh.state()).toEqual({
        onHand: [7],
        ledger: [['ADJUSTMENT', 4]],
        line: 'PENDING_PICK',
      });
    }
  });

  it('issues only the rest again when a part of the quantity was returned', async () => {
    const part = await seed('1.000');
    await part.undo(part.bin.id).expect(200);
    await part.cancelOrder();
    expect(await importAgain('4.000')).toEqual([
      expect.objectContaining({
        code: 'IMPORT_ORDER_LINE_ALREADY_RETURNED',
        params: { quantity: '1', unit: 'pcs' },
      }),
    ]);
    const fresh = await controls(part);
    await fresh.undo(part.bin.id).expect(200);
    expect((await fresh.state()).onHand).toEqual([7]);
  });

  it('issues the part again when it stayed issued, but not when the cancellation returned what ACP issued', async () => {
    const part = await seed('4.000');
    await part.cancelOrder(await part.issuedReturns({ staysIssued: true }));
    expect(await importAgain('4.000')).toEqual([]);
    const second = await controls(part);
    await second.undo(part.bin.id).expect(200);
    await second.pick(4).expect(201);
    await second.issue().expect(200);
    expect(await second.state()).toMatchObject({
      onHand: [3],
      line: 'CONSUMED',
    });
    await second.cancelOrder(
      await second.issuedReturns({ locationId: part.bin.id }),
    );
    expect(await second.state()).toMatchObject({ onHand: [7] });
    expect(await importAgain('4.000')).toEqual([
      expect.objectContaining({
        code: 'IMPORT_ORDER_LINE_ALREADY_RETURNED',
        params: { quantity: '4', unit: 'pcs' },
      }),
    ]);
    expect(await (await controls(part)).state()).toMatchObject({
      onHand: [7],
      line: 'PENDING_PICK',
    });
  });

  it('says in the preview that a fraction of a whole unit cannot be returned, and cancels only with it staying issued', async () => {
    await run(orders, [orderCells({ expected_net_total: '15.00' })]);
    await run(tasks, [taskCells()]);
    const { planned } = await run(lines, [
      partCells({
        quantity: '1.500',
        net_amount: '15.00',
        stock_state: 'ISSUED_BEFORE_CUTOVER',
      }),
    ]);
    expect(planned[0].warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_ORDER_LINE_ISSUE_NOT_RETURNABLE',
        params: { quantity: '1.5', unit: 'pcs' },
      }),
    ]);
    const part = await controls(await seedStock(await loadOrder('O001'), 3));
    const before = await part.state();
    expect((await part.undo(part.bin.id).expect(400)).body.code).toBe(
      'STOCK_QUANTITY_NOT_WHOLE',
    );
    expect(await part.state()).toEqual(before);

    const refused = await part
      .cancel(await part.issuedReturns({ locationId: part.bin.id }))
      .expect(400);
    expect(refused.body.code).toBe('STOCK_QUANTITY_NOT_WHOLE');
    expect(await part.state()).toEqual(before);
    expect((await loadOrder('O001')).status).toBe('INTAKE');

    await part.cancelOrder(await part.issuedReturns({ staysIssued: true }));
    expect(await part.state()).toEqual(before);
    expect((await loadOrder('O001')).status).toBe('CANCELLED');
  });

  it('a line can be reduced or removed only after the undo, and neither moves stock again', async () => {
    const part = await seed('4.000');
    for (const quantity of [2, null]) {
      const response = await part.replaceLines(quantity);
      expect(response.body.code).toBe(
        'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE',
      );
    }
    await part.undo(part.bin.id).expect(200);
    expect((await part.replaceLines(2)).status).toBe(200);
    expect((await part.replaceLines(null)).status).toBe(200);
    expect(await part.state()).toEqual({
      onHand: [7],
      ledger: [['ADJUSTMENT', 4]],
      line: 'CANCELLED',
    });
  });

  it('cancelling the order after an undo books nothing', async () => {
    const part = await seed('4.000');
    await part.undo(part.bin.id).expect(200);
    await part.cancelOrder();
    expect(await part.state()).toMatchObject({
      onHand: [7],
      ledger: [['ADJUSTMENT', 4]],
    });
  });

  it('cancelling the order needs a choice for the issued part, and leaves the stock as counted when it stays issued', async () => {
    const part = await seed('4.000');
    const before = await part.state();
    const refused = await part.cancel().expect(409);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED');
    expect(await part.state()).toEqual(before);
    expect((await loadOrder('O001')).status).toBe('INTAKE');

    await part.cancelOrder(await part.issuedReturns({ staysIssued: true }));
    expect(await part.state()).toEqual({
      onHand: [3],
      ledger: [],
      line: 'CONSUMED',
    });
  });

  it('cancelling the order with a bin receives the part there once, and the next import does not issue it again', async () => {
    const part = await seed('4.000');
    await part.cancelOrder(
      await part.issuedReturns({ locationId: part.bin.id }),
    );
    expect(await part.state()).toEqual({
      onHand: [7],
      ledger: [['ADJUSTMENT', 4]],
      line: 'CANCELLED',
    });
    expect(await importAgain('4.000')).toEqual([
      expect.objectContaining({
        code: 'IMPORT_ORDER_LINE_ALREADY_RETURNED',
        params: { quantity: '4', unit: 'pcs' },
      }),
    ]);
  });

  it('returns a part of the quantity when the line is lowered, and the rest with the cancellation (AUT-4827)', async () => {
    const part = await seed('4.000');
    await part.reduce(4, 3).expect(200);
    expect(await part.state()).toEqual({
      onHand: [4],
      ledger: [['ADJUSTMENT', 1]],
      line: 'CONSUMED',
    });

    await part.cancelOrder(
      await part.issuedReturns({ locationId: part.bin.id }),
    );
    expect(await part.state()).toEqual({
      onHand: [7],
      ledger: [
        ['ADJUSTMENT', 1],
        ['ADJUSTMENT', 3],
      ],
      line: 'CANCELLED',
    });
  });

  it('takes back what ACP issued first and then the part from before the cutover', async () => {
    const part = await seed('1.000');
    await part.pick(3).expect(201);
    await part.issue().expect(200);
    expect(await part.state()).toMatchObject({ onHand: [0], line: 'CONSUMED' });

    // The normal undo needs no bin and stages the parts again.
    await part.undo().expect(200);
    expect(await part.state()).toMatchObject({ onHand: [0] });
    expect((await part.undo().expect(422)).body.code).toBe(
      'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED',
    );
    await part.undo(part.bin.id).expect(200);
    const { onHand, ledger } = await part.state();
    expect(onHand).toEqual([1]);
    expect(ledger.at(-1)).toEqual(['ADJUSTMENT', 1]);
  });

  it('turns no other slice without a booking into stock', async () => {
    const part = await seed('4.000');
    await suite.prisma.externalIdMapping.deleteMany({
      where: { ...tenant(), entity_id: part.line.id },
    });
    expect((await part.undo(part.bin.id).expect(409)).body.code).toBe(
      'WORKSHOP_PART_NOT_ISSUED',
    );
    expect(await part.state()).toMatchObject({ onHand: [3], ledger: [] });
  });
});
