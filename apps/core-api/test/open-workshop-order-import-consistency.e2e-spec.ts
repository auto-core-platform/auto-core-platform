import {
  laborCells,
  orderCells,
  partCells,
  taskCells,
} from '../src/import/open-workshop-order-import.fixture.js';
import {
  codes,
  setupOpenOrderImportSuite,
} from './helpers/open-order-import-suite.js';

const created = { action: 'CREATE', errors: [], warnings: [] };
const refused = (code: string) => ({
  action: 'ERROR',
  errors: [code],
  warnings: [],
});
const skipped = (...warnings: string[]) => ({
  action: 'SKIP',
  errors: [],
  warnings,
});

describe('Open workshop order import: whole orders and changed data (e2e)', () => {
  const {
    suite,
    orders,
    tasks,
    lines,
    tenant,
    run,
    entityId,
    loadOrder,
    configurePayers,
    customerId,
    cancel,
  } = setupOpenOrderImportSuite('aut631-consistency');

  it('lists orders without tasks, without lines and with another total, before anything is applied', async () => {
    await configurePayers();
    await run(
      orders,
      ['V001', 'V002', 'V003', 'V004'].map((vehicle, index) =>
        orderCells({
          external_id: `O00${index + 1}`,
          original_order_no: `OLD-W0${index + 1}`,
          vehicle_external_id: vehicle,
        }),
      ),
    );
    await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
      taskCells({ external_id: 'T004', order_external_id: 'O004' }),
    ]);
    const job = await lines.dryRun([
      laborCells(),
      laborCells({
        external_id: 'L004',
        task_external_id: 'T004',
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
    ]);
    expect((await lines.rowsOf(job.id)).map(codes)).toEqual([
      created,
      { ...created, warnings: ['IMPORT_ORDER_LINE_PAYER_RATE'] },
    ]);
    const difference = (
      id: string,
      planned_net: string,
      task_count: number,
      line_count: number,
    ) =>
      expect.objectContaining({
        external_id: id,
        expected_net: '100.00',
        planned_net,
        task_count,
        line_count,
      });
    expect(job.totals?.open_orders).toEqual({
      checked: 4,
      differing: 3,
      orders: [
        difference('O002', '0.00', 1, 0),
        difference('O003', '0.00', 0, 0),
        difference('O004', '80.00', 1, 1),
      ],
    });
    const applied = await lines.applyJob(job.id);
    expect(applied.totals?.open_orders).toEqual(job.totals?.open_orders);
  });

  it('takes over warranty and internal lines with their bearer and price', async () => {
    await configurePayers();
    await run(orders, [orderCells({ expected_net_total: '140.00' })]);
    await run(tasks, [taskCells()]);
    const { job, planned } = await run(lines, [
      partCells({
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
      laborCells({
        external_id: 'L002',
        line_no: '2',
        cost_bearer: 'INTERNAL',
        payer_customer_external_id: '',
      }),
    ]);
    expect(planned.map(codes)).toEqual([created, created]);
    expect(job.totals?.open_orders).toEqual({
      checked: 1,
      differing: 0,
      orders: [],
    });
    expect(
      (await loadOrder('O001')).tasks[0].line_items.map((line) => [
        line.cost_bearer,
        line.unit_price.toFixed(2),
      ]),
    ).toEqual([
      ['WARRANTY', '10.00'],
      ['INTERNAL', '100.00'],
    ]);
  });

  it('keeps the bearer of each task, and a line without one is planned and totalled with it', async () => {
    await configurePayers();
    // 80.00 is the warranty payer's labor rate: billed to the customer, the first line would stay at 100.00.
    await run(orders, [orderCells({ expected_net_total: '180.00' })]);
    const imported = await run(tasks, [
      taskCells({
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
      taskCells({
        external_id: 'T002',
        task_no: '2',
        cost_bearer: 'INTERNAL',
      }),
    ]);
    expect(imported.planned.map(codes)).toEqual([created, created]);
    const { job, planned } = await run(lines, [
      laborCells({ cost_bearer: '', payer_customer_external_id: 'C002' }),
      laborCells({
        external_id: 'L002',
        task_external_id: 'T002',
        cost_bearer: '',
        payer_customer_external_id: '',
      }),
    ]);
    expect(planned.map(codes)).toEqual([
      { ...created, warnings: ['IMPORT_ORDER_LINE_PAYER_RATE'] },
      created,
    ]);
    expect(planned[0].warnings[0].params).toEqual({
      billed: '80.00',
      imported: '100.00',
    });
    expect(job.totals?.open_orders).toEqual({
      checked: 1,
      differing: 0,
      orders: [],
    });
    expect(
      (await loadOrder('O001')).tasks.map((task) => [
        task.cost_bearer,
        task.line_items.map((line) => line.cost_bearer),
      ]),
    ).toEqual([
      ['WARRANTY', [null]],
      ['INTERNAL', [null]],
    ]);
  });

  it.each([
    ['first', ['L001', 'L002', 'L003']],
    ['last', ['L002', 'L003', 'L001']],
  ])(
    'writes no line of an order when its %s row is refused only at apply, and all of them after the correction',
    async (_place, order) => {
      await configurePayers();
      await run(orders, [
        orderCells({ expected_net_total: '180.00' }),
        orderCells({
          external_id: 'O002',
          original_order_no: 'OLD-W02',
          vehicle_external_id: 'V002',
        }),
      ]);
      await run(tasks, [
        taskCells(),
        taskCells({ external_id: 'T002', order_external_id: 'O002' }),
      ]);
      const cells: Record<string, Record<string, string>> = {
        L001: partCells({
          cost_bearer: 'WARRANTY',
          payer_customer_external_id: 'C002',
        }),
        L002: laborCells({ external_id: 'L002', line_no: '2' }),
        L003: partCells({ external_id: 'L003', line_no: '3' }),
      };
      const file = [
        ...order.map((id) => cells[id]),
        laborCells({ external_id: 'L009', task_external_id: 'T002' }),
      ];
      const job = await lines.dryRun(file);
      expect((await lines.rowsOf(job.id)).map(codes)).toEqual(
        file.map(() => created),
      );
      const setPayer = async (externalId: string) =>
        suite.prisma.costBearerPayer.updateMany({
          where: { ...tenant(), cost_bearer: 'WARRANTY' },
          data: { payer_customer_id: await customerId(externalId) },
        });
      await setPayer('C001');
      const applied = await lines.applyJob(job.id);
      expect(job.totals?.open_orders).toMatchObject({ checked: 2, orders: [] });
      expect(applied.totals?.open_orders).toMatchObject({
        checked: 2,
        orders: [{ external_id: 'O001', planned_net: '0.00', line_count: 0 }],
      });

      const rows = await lines.rowsOf(job.id);
      const blocker = order.indexOf('L001');
      expect(rows.map((row) => row.errors.map((issue) => issue.code))).toEqual([
        ...order.map((id) => [
          id === 'L001'
            ? 'IMPORT_ORDER_PAYER_MISMATCH'
            : 'IMPORT_ORDER_SIBLING_REFUSED',
        ]),
        [],
      ]);
      expect(rows[blocker === 0 ? 1 : 0].errors[0].params).toEqual({
        row: String(rows[blocker].row_no),
        line: 'L001',
      });
      expect((await loadOrder('O001')).tasks[0].line_items).toEqual([]);
      expect((await loadOrder('O002')).tasks[0].line_items).toHaveLength(1);

      await setPayer('C002');
      const again = await run(lines, file);
      expect(again.rows.map((row) => row.action)).toEqual([
        'CREATE',
        'CREATE',
        'CREATE',
        'SKIP',
      ]);
      expect((await loadOrder('O001')).tasks[0].line_items).toHaveLength(3);
      expect(again.applied.totals?.open_orders).toEqual({
        checked: 2,
        differing: 0,
        orders: [],
      });
      expect(await lines.audits(again.job.id)).toHaveLength(3);
    },
  );

  it('refuses rows at apply when order, customer or vehicle changed since the preview', async () => {
    const other = {
      external_id: 'O002',
      original_order_no: 'OLD-W02',
      customer_external_id: 'C002',
      vehicle_external_id: 'V002',
    };
    const blocked = await orders.dryRun([orderCells(other)]);
    await suite.prisma.customer.updateMany({
      where: { ...tenant(), company_name: 'Beta Leasing GmbH' },
      data: { block_level: 'ALL' },
    });
    await orders.applyJob(blocked.id);
    expect((await orders.rowsOf(blocked.id)).map(codes)).toEqual([
      refused('CUSTOMER_BLOCKED_ORDERS'),
    ]);

    const second = await orders.dryRun([
      orderCells({ external_id: 'O003', original_order_no: 'OLD-W03' }),
    ]);
    await run(orders, [orderCells()]);
    await orders.applyJob(second.id);
    expect((await orders.rowsOf(second.id)).map(codes)).toEqual([
      refused('IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER'),
    ]);

    await run(tasks, [taskCells()]);
    const started = await lines.dryRun([laborCells()]);
    await suite.prisma.workshopOrder.updateMany({
      where: tenant(),
      data: { status: 'IN_PROGRESS' },
    });
    await lines.applyJob(started.id);
    expect((await lines.rowsOf(started.id)).map((row) => row.action)).toEqual([
      'ERROR',
    ]);
    expect((await loadOrder('O001')).tasks[0].line_items).toEqual([]);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(1);
  });

  it('imports a cancelled order again only with the option, as a new order that takes over the old numbers', async () => {
    const files = async (options = {}) => [
      await run(orders, [orderCells()], options),
      await run(tasks, [taskCells()], options),
      await run(lines, [laborCells()], options),
    ];
    await files();
    const old = await loadOrder('O001');
    await cancel(old.id).expect((response) =>
      expect(response.status).toBeLessThan(300),
    );

    const plain = await files();
    expect(plain.map(({ rows }) => rows.map(codes))).toEqual([
      [skipped('IMPORT_ORDER_CANCELLED_IN_ACP')],
      [skipped()],
      [skipped()],
    ]);
    expect(await entityId('O001')).toBe(old.id);

    const option = { open_order_reimport_cancelled: true };
    const again = await files(option);
    expect(again.map(({ rows }) => rows.map(codes))).toEqual([
      [{ ...created, warnings: ['IMPORT_ORDER_IMPORTED_AGAIN'] }],
      [created],
      [created],
    ]);
    const fresh = await loadOrder('O001');
    expect(fresh.id).not.toBe(old.id);
    expect(fresh).toMatchObject({ status: 'INTAKE' });
    expect(fresh.tasks[0].line_items).toHaveLength(1);
    const kept = await suite.prisma.workshopOrder.findFirstOrThrow({
      where: { ...tenant(), id: old.id },
      include: { tasks: { include: { line_items: true } } },
    });
    expect(kept.status).toBe('CANCELLED');
    expect(kept.tasks[0].line_items).toHaveLength(1);
    const audits = await orders.audits(again[0].job.id);
    expect(audits.map((row) => [row.action, row.entity_id]).sort()).toEqual(
      [
        ['CREATE', fresh.id],
        ['UPDATE', old.id],
      ].sort(),
    );

    // The new order is open, so the option has nothing left to do.
    expect((await files(option)).map(({ rows }) => rows.map(codes))).toEqual([
      [skipped()],
      [skipped()],
      [skipped()],
    ]);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(2);
  });

  it('does not replace the order when it is no longer cancelled at apply', async () => {
    await run(orders, [orderCells()]);
    const old = await loadOrder('O001');
    const setStatus = (status: 'CANCELLED' | 'COMPLETED') =>
      suite.prisma.workshopOrder.updateMany({
        where: { ...tenant(), id: old.id },
        data: { status },
      });
    await setStatus('CANCELLED');
    const job = await orders.dryRun([orderCells()], {
      open_order_reimport_cancelled: true,
    });
    // A completed order does not block the vehicle, so only the replacement rule can refuse the row.
    await setStatus('COMPLETED');
    await orders.applyJob(job.id);
    expect((await orders.rowsOf(job.id))[0]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'IMPORT_ROW_STALE' }],
    });
    expect(await entityId('O001')).toBe(old.id);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(1);
  });

  it('replaces a cancelled order only once when two previews planned it', async () => {
    await run(orders, [orderCells()]);
    const old = await entityId('O001');
    await cancel(old);
    const option = { open_order_reimport_cancelled: true };
    const first = await orders.dryRun([orderCells()], option);
    const second = await orders.dryRun([orderCells()], option);
    await orders.applyJob(first.id);
    const fresh = await entityId('O001');
    expect(fresh).not.toBe(old);
    // Out of the way of the rule "one open order per vehicle", which would answer first.
    await suite.prisma.workshopOrder.updateMany({
      where: { ...tenant(), id: fresh },
      data: { status: 'COMPLETED' },
    });
    await orders.applyJob(second.id);
    expect((await orders.rowsOf(second.id))[0]).toMatchObject({
      action: 'ERROR',
      errors: [{ code: 'IMPORT_ROW_STALE' }],
    });
    expect(await entityId('O001')).toBe(fresh);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(2);
  });

  it('brings back a line and a task that were deleted in ACP before the order was cancelled', async () => {
    const other = {
      external_id: 'O002',
      original_order_no: 'OLD-W02',
      vehicle_external_id: 'V002',
    };
    const files = async (options = {}) => [
      await run(orders, [orderCells(), orderCells(other)], options),
      await run(
        tasks,
        [
          taskCells(),
          taskCells({ external_id: 'T002', task_no: '2' }),
          taskCells({ external_id: 'T003', order_external_id: 'O002' }),
        ],
        options,
      ),
      await run(
        lines,
        [
          laborCells(),
          laborCells({ external_id: 'L002', line_no: '2' }),
          laborCells({ external_id: 'L003', task_external_id: 'T002' }),
          laborCells({ external_id: 'L004', task_external_id: 'T003' }),
          laborCells({
            external_id: 'L005',
            task_external_id: 'T003',
            line_no: '2',
          }),
        ],
        options,
      ),
    ];
    const lineIds = async (order: string) =>
      (await loadOrder(order)).tasks.map((task) =>
        task.line_items.map((line) => line.id),
      );
    await files();
    const old = await loadOrder('O001');
    const kept = await loadOrder('O002');
    await suite.prisma.workshopTaskLineItem.deleteMany({
      where: {
        ...tenant(),
        id: {
          in: [old.tasks[0].line_items[1].id, kept.tasks[0].line_items[1].id],
        },
      },
    });
    await suite.prisma.workshopTask.deleteMany({
      where: { ...tenant(), id: old.tasks[1].id },
    });
    await cancel(old.id);

    const again = await files({ open_order_reimport_cancelled: true });
    expect(again.map(({ rows }) => rows.map(({ action }) => action))).toEqual([
      ['CREATE', 'SKIP'],
      ['CREATE', 'CREATE', 'SKIP'],
      // The line deleted from the order that goes on stays deleted.
      ['CREATE', 'CREATE', 'CREATE', 'SKIP', 'SKIP'],
    ]);
    expect((await lineIds('O001')).map((ids) => ids.length)).toEqual([2, 1]);
    expect(await lineIds('O002')).toEqual([[kept.tasks[0].line_items[0].id]]);
  });

  it('names the order without lines that keeps the vehicle busy, in the preview and at apply', async () => {
    const second = orderCells({
      external_id: 'O009',
      original_order_no: 'OLD-W09',
    });
    const planned = await orders.dryRun([second]);
    await run(orders, [orderCells()]);
    await run(tasks, [taskCells()]);
    await run(lines, [laborCells({ payer_customer_external_id: 'C404' })]);
    const { order_number: orderNumber } = await loadOrder('O001');
    const refusal = {
      action: 'ERROR',
      errors: [
        {
          code: 'IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER',
          params: { orderNumber },
        },
      ],
    };
    const preview = await orders.dryRun([second]);
    expect((await orders.rowsOf(preview.id))[0]).toMatchObject({
      action: 'CREATE',
      warnings: [{ code: 'IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER' }],
    });
    // Planned before O001 existed, so nobody was warned: applying it is refused.
    await orders.applyJob(planned.id);
    expect((await orders.rowsOf(planned.id))[0]).toMatchObject(refusal);

    await run(lines, [laborCells()]);
    // AUT-4395: a preview that names the order takes the second one over.
    const filled = await orders.dryRun([second]);
    expect((await orders.rowsOf(filled.id))[0]).toMatchObject({
      action: 'CREATE',
      errors: [],
      warnings: [{ code: 'VEHICLE_HAS_ACTIVE_ORDER', params: { orderNumber } }],
    });
    await orders.applyJob(filled.id);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(2);
  });

  it('keeps an order without lines on the list after it moved on in ACP, until it has lines or is cancelled', async () => {
    await run(orders, [
      orderCells(),
      orderCells({
        external_id: 'O002',
        original_order_no: 'OLD-W02',
        vehicle_external_id: 'V002',
      }),
    ]);
    await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
    const listed = async () => {
      const { applied } = await run(lines, [
        laborCells({ external_id: 'L002', task_external_id: 'T002' }),
      ]);
      const check = applied.totals?.open_orders;
      return [check?.checked, check?.orders.map((row) => row.external_id)];
    };
    const id = await entityId('O001');
    for (const status of ['INTAKE', 'IN_PROGRESS', 'COMPLETED'] as const) {
      await suite.prisma.workshopOrder.updateMany({
        where: { ...tenant(), id },
        data: { status },
      });
      expect([status, ...(await listed())]).toEqual([status, 2, ['O001']]);
    }
    await suite.prisma.workshopOrder.updateMany({
      where: { ...tenant(), id },
      data: { status: 'CANCELLED' },
    });
    expect(await listed()).toEqual([1, []]);
    await suite.prisma.workshopOrder.updateMany({
      where: { ...tenant(), id },
      data: { status: 'COMPLETED' },
    });
    const [task] = (await loadOrder('O001')).tasks;
    await suite.prisma.workshopTaskLineItem.create({
      data: {
        ...tenant(),
        workshop_task_id: task.id,
        type: 'FEE',
        item_no: 'FEE',
        description: 'Synthetic',
        quantity: 1,
        unit_price: 100,
      },
    });
    expect(await listed()).toEqual([1, []]);
  });

  it('leaves out orders without any amount and says why the others differ', async () => {
    const order = (index: number, expected_net_total: string) =>
      orderCells({
        external_id: `O00${index}`,
        original_order_no: `OLD-W0${index}`,
        vehicle_external_id: `V00${index}`,
        expected_net_total,
      });
    await run(orders, [
      order(1, '0.00'),
      order(2, '0.00'),
      order(3, '29.99'),
      order(4, '50.00'),
    ]);
    await run(
      tasks,
      [1, 2, 3, 4].map((index) =>
        taskCells({
          external_id: `T00${index}`,
          order_external_id: `O00${index}`,
        }),
      ),
    );
    const fee = (index: number, overrides: Record<string, string>) =>
      laborCells({
        external_id: `L00${index}`,
        task_external_id: `T00${index}`,
        line_kind: 'FEE',
        labor_operation_external_id: '',
        unit: 'pcs',
        ...overrides,
      });
    const refusedLine = fee(2, { payer_customer_external_id: 'C404' });
    const rounded = fee(3, {
      quantity: '3.000',
      unit_price_net: '10.00',
      allocated_order_discount_net: '0.01',
      net_amount: '29.99',
    });
    const reasons = async (rows: Record<string, string>[]) => {
      const job = await lines.dryRun(rows);
      const preview = job.totals?.open_orders;
      const applied = await lines.applyJob(job.id);
      expect(applied.totals?.open_orders).toEqual(preview);
      return Object.fromEntries(
        (preview?.orders ?? []).map((row) => [row.external_id, row.reason]),
      );
    };
    expect(await reasons([refusedLine, rounded])).toEqual({
      O002: 'LINE_REFUSED',
      O003: 'ROUNDING',
      O004: 'NO_LINES',
    });
    // O004 now has a line whose amount is not the one of the order, which rounding does not explain. The others keep the
    // reason of the earlier file.
    expect(await reasons([fee(4, {})])).toEqual({
      O002: 'LINE_REFUSED',
      O003: 'ROUNDING',
      O004: null,
    });
  });

  it('refuses a task at apply when its payer is not the one of the preview any more', async () => {
    await configurePayers();
    await run(orders, [orderCells()]);
    const job = await tasks.dryRun([
      taskCells({
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
    ]);
    expect((await tasks.rowsOf(job.id)).map(codes)).toEqual([created]);
    await suite.prisma.costBearerPayer.updateMany({
      where: tenant(),
      data: { payer_customer_id: await customerId('C001') },
    });
    await tasks.applyJob(job.id);
    expect((await tasks.rowsOf(job.id)).map(codes)).toEqual([
      refused('IMPORT_ORDER_PAYER_MISMATCH'),
    ]);
    expect((await loadOrder('O001')).tasks).toEqual([]);
  });

  it('says when an imported order was partly invoiced in the old system since', async () => {
    await run(orders, [orderCells()]);
    const { rows } = await run(orders, [
      orderCells({ partially_invoiced: 'true' }),
    ]);
    expect(rows.map(codes)).toEqual([
      skipped('IMPORT_ORDER_INVOICED_AFTER_IMPORT'),
    ]);
  });

  it('tells left out, refused and unknown parents apart, always by the last file', async () => {
    const children = async () =>
      [await run(tasks, [taskCells()]), await run(lines, [laborCells()])].map(
        ({ rows }) => codes(rows[0]),
      );
    await run(orders, [orderCells({ partially_invoiced: 'true' })]);
    expect(await children()).toEqual([
      skipped('IMPORT_ORDER_PARENT_EXCLUDED'),
      skipped('IMPORT_ORDER_PARENT_EXCLUDED'),
    ]);
    await run(orders, [orderCells({ customer_external_id: 'C404' })]);
    expect(await children()).toEqual([
      refused('IMPORT_ORDER_PARENT_REFUSED'),
      refused('IMPORT_ORDER_PARENT_REFUSED'),
    ]);
    // A row that cannot even be read was refused as well.
    await run(orders, [orderCells({ kind: 'NONSENSE' })]);
    expect((await children())[0]).toEqual(
      refused('IMPORT_ORDER_PARENT_REFUSED'),
    );

    await run(orders, [orderCells({ partially_invoiced: 'true' })]);
    await run(tasks, [taskCells()]);
    await run(orders, [orderCells()]);
    const { rows } = await run(lines, [laborCells()]);
    expect(rows.map(codes)).toEqual([
      refused('IMPORT_ORDER_PARENT_NOT_IMPORTED'),
    ]);
    expect(await children()).toEqual([created, created]);
  });
});
