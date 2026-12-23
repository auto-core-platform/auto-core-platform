import { Logger } from '@nestjs/common';
import type { ImportEntityType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import type {
  ImportJobOptions,
  ImportJobTotals,
} from '../src/import/import.types.js';
import {
  laborCells,
  LINE_HEADERS,
  ORDER_HEADERS,
  orderCells,
  partCells,
  TASK_HEADERS,
  taskCells,
} from '../src/import/open-workshop-order-import.fixture.js';
import { OPEN_ORDER_MAX_ROWS } from '../src/import/open-workshop-order-import.types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { setupBackgroundImportSuite } from './helpers/background-import-suite.js';
import {
  COLLIDING_LINE,
  withCollidingLines,
} from './helpers/open-order-import-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

const SOURCE = 'legacy-dms';

type Cells = Record<string, string>;

jest.setTimeout(60_000);

describe('Open workshop order import across background batches (AUT-631, e2e)', () => {
  const background = setupBackgroundImportSuite();
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;

  beforeEach(async () => {
    tenant = await createTestTenant(background.prisma, 'aut631-background');
    prisma = createTenantAwarePrisma(background.prisma, tenant.tenantId);
    token = createTestAuthToken(background.app.get(AuthService), tenant);
    await prisma.importSource.createMany({
      skipDuplicates: true,
      data: { tenant_id: tenant.tenantId, key: SOURCE, label: SOURCE },
    });
    await run(
      'CUSTOMER',
      ['external_id', 'type', 'company_name'],
      ['C001', 'C002'].map((id) => ({
        external_id: id,
        type: 'COMPANY',
        company_name: `Synthetic ${id}`,
      })),
    );
    await run(
      'VEHICLE',
      ['external_id', 'vin', 'make', 'model', 'year'],
      [1, 2, 3, 4].map((index) => ({
        external_id: `V00${index}`,
        vin: `TESTVN0000000000${index}`,
        make: 'Testmarke',
        model: 'Modell A',
        year: '2020',
      })),
    );
  });

  afterEach(() => cleanupTestTenantGraph(background.prisma, tenant.tenantId));

  afterAll(() => background.close());

  const dryRun = (
    entityType: ImportEntityType,
    headers: string[],
    rows: Cells[],
    options?: ImportJobOptions,
  ) =>
    background.dryRun(tenant, token, {
      entityType,
      sourceSystem: SOURCE,
      headers,
      rows: rows.map((row) => headers.map((header) => row[header] ?? '')),
      options,
    });

  const apply = (jobId: string) => background.apply(tenant, token, jobId);

  async function run(...input: Parameters<typeof dryRun>): Promise<string> {
    const jobId = await dryRun(...input);
    await apply(jobId);
    return jobId;
  }

  /** Error codes per external id; an empty list for a row that is taken over or skipped. */
  async function errorsOf(jobId: string) {
    const rows = await prisma.importJobRow.findMany({
      where: { import_job_id: jobId },
      orderBy: { row_no: 'asc' },
    });
    return Object.fromEntries(
      rows.map((row) => [
        row.external_id,
        ((row.errors_json ?? []) as { code: string }[]).map(
          (issue) => issue.code,
        ),
      ]),
    );
  }

  const openOrders = async (jobId: string) => {
    const job = await prisma.importJob.findFirstOrThrow({
      where: { id: jobId },
    });
    return (job.totals_json as ImportJobTotals).open_orders;
  };

  const lineCounts = async () => {
    const orders = await prisma.workshopOrder.findMany({
      where: { tenant_id: tenant.tenantId },
      include: {
        vehicle: { select: { vin: true } },
        tasks: { include: { line_items: true } },
      },
    });
    return Object.fromEntries(
      orders.map((order) => [
        order.vehicle.vin?.slice(-1),
        order.tasks.flatMap((task) => task.line_items).length,
      ]),
    );
  };

  /** Order O00n on vehicle V00n. */
  const order = (index: number, overrides: Cells = {}) =>
    orderCells({
      external_id: `O00${index}`,
      original_order_no: `OLD-W0${index}`,
      vehicle_external_id: `V00${index}`,
      ...overrides,
    });

  it('imports the order although an older quote of the vehicle is in an earlier batch', async () => {
    const quote = { kind: 'QUOTE', odometer: '', fuel_level: '' };
    const jobId = await run(
      'OPEN_WORKSHOP_ORDER',
      ORDER_HEADERS,
      [
        order(1, { ...quote, external_id: 'Q001' }),
        order(2),
        order(3),
        order(4),
        order(1),
      ],
      { open_order_quotes: 'draft_estimate' },
    );
    expect(await errorsOf(jobId)).toEqual({
      Q001: ['IMPORT_ORDER_SECOND_FOR_VEHICLE'],
      O002: [],
      O003: [],
      O004: [],
      O001: [],
    });
  });

  /** O001 with the tasks T001 and T011, O002 with T002. */
  async function importTwoOrders() {
    await run('OPEN_WORKSHOP_ORDER', ORDER_HEADERS, [order(1), order(2)]);
    await run('OPEN_WORKSHOP_ORDER', TASK_HEADERS, [
      taskCells(),
      taskCells({ external_id: 'T011', task_no: '2' }),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
  }

  it('refuses all lines of an order spread over batches in the preview, and lists it once', async () => {
    await importTwoOrders();
    const line = (id: string, task: string, overrides: Cells = {}) =>
      laborCells({
        external_id: id,
        task_external_id: task,
        labor_operation_external_id: '',
        line_kind: 'FEE',
        unit: 'pcs',
        ...overrides,
      });
    const file = (bearer: Cells) => [
      line('A1', 'T001'),
      line('B1', 'T002'),
      line('A2', 'T001', { line_no: '2' }),
      line('B2', 'T002', { line_no: '2' }),
      // Another task of the same order, two batches further on.
      line('A3', 'T011', bearer),
    ];
    const jobId = await dryRun(
      'OPEN_WORKSHOP_ORDER',
      LINE_HEADERS,
      file({ payer_customer_external_id: 'C002' }),
    );
    const preview = await openOrders(jobId);
    await apply(jobId);
    expect(await errorsOf(jobId)).toEqual({
      A1: ['IMPORT_ORDER_SIBLING_REFUSED'],
      B1: [],
      A2: ['IMPORT_ORDER_SIBLING_REFUSED'],
      B2: [],
      A3: ['IMPORT_ORDER_PAYER_MISMATCH'],
    });
    expect(await lineCounts()).toEqual({ 1: 0, 2: 2 });
    expect(await openOrders(jobId)).toEqual(preview);
    expect(preview).toMatchObject({
      checked: 2,
      differing: 2,
      orders: [
        { external_id: 'O001', line_count: 0, task_count: 2 },
        { external_id: 'O002', planned_net: '200.00', line_count: 2 },
      ],
    });

    const again = await run('OPEN_WORKSHOP_ORDER', LINE_HEADERS, file({}));
    expect(Object.values(await errorsOf(again)).flat()).toEqual([]);
    expect(await lineCounts()).toEqual({ 1: 3, 2: 2 });
  });

  it('refuses an order with too many lines across batches with the same message, and imports the next one', async () => {
    await importTwoOrders();
    // Neither task has too many lines on its own.
    const rows = Array.from({ length: OPEN_ORDER_MAX_ROWS + 1 }, (_, index) =>
      partCells({
        external_id: `A${index}`,
        task_external_id: index % 2 ? 'T001' : 'T011',
        line_no: String(index + 1),
      }),
    );
    const jobId = await run('OPEN_WORKSHOP_ORDER', LINE_HEADERS, [
      ...rows,
      partCells({ external_id: 'B1', task_external_id: 'T002' }),
    ]);
    const errors = await errorsOf(jobId);
    expect(new Set(rows.map((row) => errors[row.external_id].join()))).toEqual(
      new Set(['IMPORT_ORDER_TOO_MANY_LINES']),
    );
    expect(errors.B1).toEqual([]);
    expect(await lineCounts()).toEqual({ 1: 0, 2: 1 });
    expect((await openOrders(jobId))?.orders[0]).toMatchObject({
      external_id: 'O001',
      reason: 'LINE_REFUSED',
    });
  });

  it('refuses an order whose lines collide with other changes every time, and imports the next one', async () => {
    await importTwoOrders();
    const jobId = await dryRun('OPEN_WORKSHOP_ORDER', LINE_HEADERS, [
      laborCells({ external_id: 'A1', labor_operation_external_id: 'X' }),
      partCells({
        external_id: 'A2',
        line_no: '2',
        description: COLLIDING_LINE,
      }),
      partCells({ external_id: 'B1', task_external_id: 'T002' }),
    ]);
    const warn = jest.spyOn(Logger.prototype, 'warn');
    await withCollidingLines(background.prisma, () => apply(jobId));
    const refused = warn.mock.calls
      .map(([message]) => String(message))
      .filter((message) => message.includes('Import apply row failed'));
    warn.mockRestore();
    expect(refused).toEqual([
      `Import apply row failed jobId=${jobId} rowNo=1 cause=ImportRowGroupError(P2034)`,
    ]);
    expect(await errorsOf(jobId)).toEqual({
      A1: ['IMPORT_ORDER_WRITE_TIMEOUT'],
      A2: ['IMPORT_ORDER_WRITE_TIMEOUT'],
      B1: [],
    });
    expect(await lineCounts()).toEqual({ 1: 0, 2: 1 });
  });

  it('leaves no partly filled order when a row in a later batch fails at apply', async () => {
    await run('OPEN_WORKSHOP_ORDER', ORDER_HEADERS, [order(1), order(2)]);
    await run('OPEN_WORKSHOP_ORDER', TASK_HEADERS, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenant.tenantId },
      create: {
        tenant_id: tenant.tenantId,
        workshop_order_prefix: 'WO-',
        split_invoicing_enabled: true,
      },
      update: { split_invoicing_enabled: true },
    });
    const payer = async (externalId: string) => {
      const mapping = await prisma.externalIdMapping.findFirstOrThrow({
        where: {
          tenant_id: tenant.tenantId,
          entity_type: 'CUSTOMER',
          external_id: externalId,
        },
      });
      return { payer_customer_id: mapping.entity_id };
    };
    await prisma.costBearerPayer.create({
      data: {
        tenant_id: tenant.tenantId,
        cost_bearer: 'WARRANTY',
        ...(await payer('C002')),
      },
    });
    const part = (id: string, overrides: Cells = {}) =>
      partCells({ external_id: id, line_no: id.slice(1), ...overrides });
    const jobId = await dryRun('OPEN_WORKSHOP_ORDER', LINE_HEADERS, [
      part('A1'),
      part('A2'),
      part('B1', { task_external_id: 'T002' }),
      part('A3'),
      part('A4', {
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
    ]);
    expect(Object.values(await errorsOf(jobId)).flat()).toEqual([]);
    await prisma.costBearerPayer.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: await payer('C001'),
    });
    await apply(jobId);
    expect(await errorsOf(jobId)).toEqual({
      A1: ['IMPORT_ORDER_SIBLING_REFUSED'],
      A2: ['IMPORT_ORDER_SIBLING_REFUSED'],
      B1: [],
      A3: ['IMPORT_ORDER_SIBLING_REFUSED'],
      A4: ['IMPORT_ORDER_PAYER_MISMATCH'],
    });
    expect(await lineCounts()).toEqual({ 1: 0, 2: 1 });
  });
});
