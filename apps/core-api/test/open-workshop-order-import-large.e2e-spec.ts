import {
  laborCells,
  orderCells,
  taskCells,
} from '../src/import/open-workshop-order-import.fixture.js';
import { OPEN_ORDER_MAX_ROWS } from '../src/import/open-workshop-order-import.types.js';
import {
  COLLIDING_LINE,
  codes,
  setupOpenOrderImportSuite,
  withCollidingLines,
} from './helpers/open-order-import-suite.js';

type Cells = Record<string, string>;

/** One row has 15 seconds; an order has to stay far below that. */
const WELL_WITHIN_LIMIT_MS = 7_500;

jest.setTimeout(60_000);

describe('Open workshop order import: orders with many lines (AUT-631, e2e)', () => {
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
  } = setupOpenOrderImportSuite('aut631-large');

  /** Orders O001 and O002 with one task each. */
  async function seedOrders(options: { expected?: string } = {}) {
    await configurePayers();
    const second = {
      external_id: 'O002',
      original_order_no: 'OLD-W02',
      vehicle_external_id: 'V002',
    };
    await run(orders, [
      orderCells({ expected_net_total: options.expected ?? '100.00' }),
      orderCells(second),
    ]);
    await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
  }

  const warranty = {
    cost_bearer: 'WARRANTY',
    payer_customer_external_id: 'C002',
  };
  /** `count` lines of O001, then one line of O002. */
  const file = (count: number, last: Cells = {}) => [
    ...Array.from({ length: count }, (_, index) =>
      laborCells({
        external_id: `L${index + 1}`,
        line_no: String(index + 1),
        ...(index === count - 1 ? last : {}),
      }),
    ),
    laborCells({ external_id: 'M1', task_external_id: 'T002' }),
  ];

  /** Stored rows in file order; the API gives them only page by page. */
  const storedRows = async (jobId: string) =>
    (
      await suite.prisma.importJobRow.findMany({
        where: { ...tenant(), import_job_id: jobId },
        orderBy: { row_no: 'asc' },
      })
    ).map(({ action, entity_id, errors_json }) => ({
      action,
      entity_id,
      errors: (errors_json ?? []) as { code: string }[],
    }));

  const lineCount = async (externalId: string) =>
    (await loadOrder(externalId)).tasks[0].line_items.length;

  async function applyTimed(jobId: string) {
    const start = Date.now();
    const applied = await lines.applyJob(jobId);
    const ms = Date.now() - start;
    process.stdout.write(`apply of ${applied.totals?.rows} rows: ${ms} ms\n`);
    return { applied, ms };
  }

  /** Another transaction that changes the order or its task, tells when it did, and commits when `until` is over. */
  async function hold(what: 'order' | 'task', until: () => Promise<void>) {
    const order = await loadOrder('O001');
    let changed = () => {};
    const isChanged = new Promise<void>((resolve) => (changed = resolve));
    const holder = suite.prisma.$transaction(
      async (tx) => {
        await (what === 'order'
          ? tx.workshopOrder.updateMany({
              where: { ...tenant(), id: order.id },
              data: { reported_issue: 'Synthetic' },
            })
          : tx.workshopTask.updateMany({
              where: { ...tenant(), id: order.tasks[0].id },
              data: { title: 'Synthetic' },
            }));
        changed();
        await until();
      },
      { timeout: 60_000 },
    );
    await isChanged;
    // Wrapped: a promise returned as it is would be awaited here.
    return { holder };
  }

  it('refuses all rows of the order in one step when its last of 150 lines fails, and imports the next order', async () => {
    await seedOrders();
    const job = await lines.dryRun(file(150, warranty));
    expect(job.totals).toMatchObject({ create: 151, error: 0 });
    await suite.prisma.costBearerPayer.updateMany({
      where: tenant(),
      data: { payer_customer_id: await customerId('C001') },
    });
    const { applied, ms } = await applyTimed(job.id);
    const rows = await storedRows(job.id);
    expect(applied.status).toBe('APPLIED');
    expect(applied.totals).toMatchObject({ create: 1, error: 150 });
    expect(rows.slice(0, 149).map((row) => row.errors[0])).toEqual(
      Array.from({ length: 149 }, () =>
        expect.objectContaining({
          code: 'IMPORT_ORDER_SIBLING_REFUSED',
          params: { row: '150', line: 'L150' },
        }),
      ),
    );
    expect(rows.slice(149)).toMatchObject([
      { action: 'ERROR', errors: [{ code: 'IMPORT_ORDER_PAYER_MISMATCH' }] },
      { action: 'CREATE', errors: [] },
    ]);
    expect(await lineCount('O001')).toBe(0);
    expect(await lineCount('O002')).toBe(1);
    expect(await lines.audits(job.id)).toHaveLength(1);
    expect(ms).toBeLessThan(WELL_WITHIN_LIMIT_MS);
  });

  it('writes the largest allowed order far below the time limit, with mapping, audit and place of every line', async () => {
    const max = OPEN_ORDER_MAX_ROWS;
    await seedOrders({ expected: `${max * 100}.00` });
    const job = await lines.dryRun(file(max));
    expect(job.totals).toMatchObject({ create: max + 1, error: 0 });
    const { applied, ms } = await applyTimed(job.id);
    expect(applied.status).toBe('APPLIED');
    expect(applied.totals).toMatchObject({
      create: max + 1,
      error: 0,
      open_orders: { checked: 2, differing: 0 },
    });
    const [task] = (await loadOrder('O001')).tasks;
    expect(task.line_items).toHaveLength(max);
    expect(task.line_items_version).toBe(max);
    expect(await entityId('line:L1')).toBe(task.line_items[0].id);
    expect(await entityId(`line:L${max}`)).toBe(task.line_items[max - 1].id);
    const audits = await lines.audits(job.id);
    expect(new Set(audits.map((audit) => audit.entity_id)).size).toBe(max + 1);
    const rows = await storedRows(job.id);
    expect(rows.slice(0, max).map((row) => row.entity_id)).toEqual(
      task.line_items.map((line) => line.id),
    );
    expect(ms).toBeLessThan(WELL_WITHIN_LIMIT_MS * 2);
  });

  it('refuses a larger order in the preview, says how many lines are possible, and imports the next order', async () => {
    const max = OPEN_ORDER_MAX_ROWS;
    await seedOrders();
    const job = await lines.dryRun(file(max + 1));
    const rows = await storedRows(job.id);
    expect(rows.slice(0, max + 1).map((row) => row.errors)).toEqual(
      Array.from({ length: max + 1 }, () => [
        expect.objectContaining({
          code: 'IMPORT_ORDER_TOO_MANY_LINES',
          params: { lines: String(max + 1), max: String(max) },
        }),
      ]),
    );
    const { applied } = await applyTimed(job.id);
    expect(applied.status).toBe('APPLIED');
    expect(await lineCount('O001')).toBe(0);
    expect(await lineCount('O002')).toBe(1);
  });

  it('refuses an order somebody keeps locked instead of leaving the job unfinished, and imports the next order', async () => {
    await seedOrders();
    const job = await lines.dryRun(file(2));
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const { holder } = await hold('task', () => released);
    try {
      const { applied, ms } = await applyTimed(job.id);
      expect(applied.status).toBe('APPLIED');
      expect(ms).toBeLessThan(WELL_WITHIN_LIMIT_MS * 2);
    } finally {
      release();
      await holder;
    }
    const late = {
      action: 'ERROR',
      errors: ['IMPORT_ORDER_WRITE_TIMEOUT'],
      warnings: [],
    };
    expect((await lines.rowsOf(job.id)).map(codes)).toEqual([
      late,
      late,
      { action: 'CREATE', errors: [], warnings: [] },
    ]);
    expect(await lineCount('O001')).toBe(0);
    expect(await lineCount('O002')).toBe(1);
    // Nothing was written, so the same file completes the order later.
    const again = await run(lines, file(2));
    expect(again.applied.totals).toMatchObject({ create: 2, skip: 1 });
    expect(await lineCount('O001')).toBe(2);
  });

  it('refuses an order whose lines collide with other changes every time, and imports the next order', async () => {
    await seedOrders();
    const job = await lines.dryRun(file(2, { description: COLLIDING_LINE }));
    await withCollidingLines(suite.basePrisma, async () => {
      expect((await lines.applyJob(job.id)).status).toBe('APPLIED');
    });
    expect(
      (await lines.rowsOf(job.id)).map((row) => codes(row).errors),
    ).toEqual([
      ['IMPORT_ORDER_WRITE_TIMEOUT'],
      ['IMPORT_ORDER_WRITE_TIMEOUT'],
      [],
    ]);
    expect(await lineCount('O001')).toBe(0);
    expect(await lineCount('O002')).toBe(1);
  });

  it.each(['order', 'task'] as const)(
    'imports the order and the next one when somebody saves the %s while its lines are written',
    async (what) => {
      await seedOrders();
      const job = await lines.dryRun(file(3));
      const { holder } = await hold(
        what,
        () => new Promise((resolve) => setTimeout(resolve, 1_000)),
      );
      const { applied } = await applyTimed(job.id);
      await holder;
      expect(applied).toMatchObject({
        status: 'APPLIED',
        totals: { create: 4, error: 0 },
      });
      expect(await lineCount('O001')).toBe(3);
      expect(await lineCount('O002')).toBe(1);
      const order = await loadOrder('O001');
      expect([order.reported_issue, order.tasks[0].title]).toContain(
        'Synthetic',
      );
    },
  );
});
