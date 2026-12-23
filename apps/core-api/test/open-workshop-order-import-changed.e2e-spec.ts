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
const second = {
  external_id: 'O002',
  original_order_no: 'OLD-W02',
  vehicle_external_id: 'V002',
};

describe('Open workshop order import: data changed in ACP around the import (AUT-631, e2e)', () => {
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
  } = setupOpenOrderImportSuite('aut631-changed');

  async function seedOrder(overrides: Record<string, string> = {}) {
    await configurePayers();
    await run(orders, [orderCells(overrides)]);
    await run(tasks, [taskCells()]);
  }

  /** Previews the lines without an issue, changes something, and applies. */
  async function applyAfter(
    rows: Record<string, string>[],
    change: () => Promise<unknown>,
  ) {
    const job = await lines.dryRun(rows);
    expect((await lines.rowsOf(job.id)).map(({ action }) => action)).toEqual(
      rows.map(() => 'CREATE'),
    );
    await change();
    const applied = await lines.applyJob(job.id);
    expect(applied.status).toBe('APPLIED');
    return (await lines.rowsOf(job.id)).map((row) => codes(row).errors);
  }

  const lineCount = () =>
    suite.prisma.workshopTaskLineItem.count({ where: tenant() });

  it('refuses the lines when they lift the order above the largest total', async () => {
    await seedOrder();
    const huge = {
      quantity: '1.000',
      unit_price_net: '5000000.00',
      net_amount: '5000000.00',
    };
    const errors = await applyAfter([laborCells(huge)], async () => {
      const [task] = (await loadOrder('O001')).tasks;
      await suite.prisma.workshopTaskLineItem.create({
        data: {
          ...tenant(),
          workshop_task_id: task.id,
          type: 'FEE',
          item_no: 'FEE',
          description: 'Synthetic',
          quantity: 1,
          unit_price: 5_000_000,
        },
      });
    });
    expect(errors).toEqual([['ESTIMATE_TOTAL_TOO_LARGE']]);
    expect(await lineCount()).toBe(1);
  });

  it('refuses warranty tasks and lines when split invoicing was switched off after the preview', async () => {
    await seedOrder();
    const warranty = {
      cost_bearer: 'WARRANTY',
      payer_customer_external_id: 'C002',
    };
    const taskJob = await tasks.dryRun([
      taskCells({ external_id: 'T002', task_no: '2', ...warranty }),
    ]);
    expect((await tasks.rowsOf(taskJob.id)).map(codes)).toEqual([created]);
    const errors = await applyAfter([partCells(warranty)], () =>
      suite.prisma.financeSettings.updateMany({
        where: tenant(),
        data: { split_invoicing_enabled: false },
      }),
    );
    expect(errors).toEqual([['SPLIT_INVOICING_DISABLED']]);
    await tasks.applyJob(taskJob.id);
    expect((await tasks.rowsOf(taskJob.id)).map(codes)).toEqual([
      refused('SPLIT_INVOICING_DISABLED'),
    ]);
    expect(await lineCount()).toBe(0);
    expect((await loadOrder('O001')).tasks).toHaveLength(1);
  });

  it.each([
    [
      'labour operation',
      laborCells(),
      () => suite.prisma.laborOperation.deleteMany({ where: tenant() }),
    ],
    [
      'part',
      partCells(),
      () => suite.prisma.catalogItem.deleteMany({ where: tenant() }),
    ],
  ])(
    'refuses a line when its %s was deleted after the preview',
    async (_what, cells, change) => {
      await seedOrder();
      expect(await applyAfter([cells], change)).toEqual([['IMPORT_ROW_STALE']]);
      expect(await lineCount()).toBe(0);
    },
  );

  it('refuses the lines when their task was moved to another order after the preview', async () => {
    await seedOrder();
    await run(orders, [orderCells(second)]);
    const other = await entityId('O002');
    const errors = await applyAfter([laborCells()], () =>
      suite.prisma.workshopTask.updateMany({
        where: tenant(),
        data: { workshop_order_id: other },
      }),
    );
    expect(errors).toEqual([['IMPORT_ROW_STALE']]);
    expect(await lineCount()).toBe(0);
  });

  it('adds every text of a task to its notes, in file order', async () => {
    await seedOrder();
    const text = (index: number) =>
      laborCells({
        external_id: `X00${index}`,
        line_no: String(index),
        line_kind: 'TEXT',
        labor_operation_external_id: '',
        description: `Synthetic text ${index}`,
        quantity: '0.000',
        unit: 'text',
        unit_price_net: '0.00',
        net_amount: '0.00',
        vat_code: '',
        cost_bearer: '',
        payer_customer_external_id: '',
        allocation_basis_points: '0',
      });
    const errors = await applyAfter([text(1), text(2)], () =>
      suite.prisma.workshopTask.updateMany({
        where: tenant(),
        data: { mechanic_notes: 'Written in ACP' },
      }),
    );
    expect(errors).toEqual([[], []]);
    const [task] = (await loadOrder('O001')).tasks;
    expect(task.mechanic_notes).toBe(
      ['Written in ACP', 'Synthetic text 1', 'Synthetic text 2'].join('\n'),
    );
    expect(task.line_items).toEqual([]);
  });

  it('says in the preview that an imported task or line was deleted in ACP', async () => {
    await seedOrder({ expected_net_total: '300.00' });
    const taskRows = [
      taskCells(),
      taskCells({ external_id: 'T002', task_no: '2' }),
    ];
    await run(tasks, taskRows);
    const lineRows = [
      laborCells(),
      laborCells({ external_id: 'L002', line_no: '2' }),
      laborCells({ external_id: 'L003', task_external_id: 'T002' }),
    ];
    await run(lines, lineRows);
    const [first, last] = (await loadOrder('O001')).tasks;
    await suite.prisma.workshopTaskLineItem.deleteMany({
      where: { ...tenant(), id: first.line_items[1].id },
    });
    await suite.prisma.workshopTask.deleteMany({
      where: { ...tenant(), id: last.id },
    });
    const skipped = { action: 'SKIP', errors: [], warnings: [] };
    const deleted = { ...skipped, warnings: ['IMPORT_ORDER_DELETED_IN_ACP'] };
    const planned = [
      (await run(tasks, taskRows)).planned,
      (await run(lines, lineRows)).planned,
    ];
    expect(planned.map((rows) => rows.map(codes))).toEqual([
      [skipped, deleted],
      [skipped, deleted, deleted],
    ]);
  });

  it('keeps the reason of a difference when a file is imported again', async () => {
    await run(orders, [
      orderCells({ expected_net_total: '29.99' }),
      orderCells(second),
    ]);
    await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
    const rounded = laborCells({
      line_kind: 'FEE',
      labor_operation_external_id: '',
      unit: 'pcs',
      quantity: '3.000',
      unit_price_net: '10.00',
      allocated_order_discount_net: '0.01',
      net_amount: '29.99',
    });
    const refusedLine = laborCells({
      external_id: 'L002',
      task_external_id: 'T002',
      payer_customer_external_id: 'C404',
    });
    const reasons = async (rows: Record<string, string>[]) => {
      const { job, applied } = await run(lines, rows);
      return [job, applied].map(({ totals }) =>
        totals?.open_orders?.orders.map((row) => [row.external_id, row.reason]),
      );
    };
    const expected = [
      ['O002', 'LINE_REFUSED'],
      ['O001', 'ROUNDING'],
    ];
    expect(await reasons([rounded, refusedLine])).toEqual([expected, expected]);
    expect(await reasons([rounded, refusedLine])).toEqual([expected, expected]);
    // Another file that does not name the refused line.
    expect(await reasons([rounded])).toEqual([expected, expected]);
  });
});
