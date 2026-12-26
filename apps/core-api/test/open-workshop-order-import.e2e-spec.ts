import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import {
  laborCells,
  LINE_HEADERS,
  ORDER_HEADERS,
  orderCells,
  partCells,
  TASK_HEADERS,
  taskCells,
  textCells,
} from '../src/import/open-workshop-order-import.fixture.js';
import {
  codes,
  setupOpenOrderImportSuite,
  SOURCE,
} from './helpers/open-order-import-suite.js';

const DAY_MS = 86_400_000;

/** Raw upload bytes: serializeCsv would prefix negative amounts with an apostrophe. */
function csv(headers: string[], rows: Record<string, string>[]): Buffer {
  const lines = rows.map((row) => headers.map((h) => row[h]).join(';'));
  return Buffer.from([headers.join(';'), ...lines].join('\n'), 'utf8');
}

/** Full UTC hour, some days from now. */
function instant(days: number, hour: number): string {
  const day = new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
  return `${day}T${String(hour).padStart(2, '0')}:00:00Z`;
}

const pastDay = (days: number) => instant(-days, 0).slice(0, 10);

/** Day of the appointment in the fixture files. */
const FIXTURE_APPOINTMENT_DAY = /\d{4}-\d{2}-\d{2}(?=T0\d:00:00Z)/g;

describe('Open workshop order import (e2e)', () => {
  const {
    suite,
    orders,
    tasks,
    lines,
    customers,
    vehicles,
    tenant,
    run,
    entityId,
    loadOrder,
    getOrder,
    customerId,
    seedStock,
  } = setupOpenOrderImportSuite('aut631-open-orders');

  it('WHEN the three files are imported THEN the order can be continued in ACP with its payer, lines and old number', async () => {
    const header = await run(orders, [
      orderCells({
        bill_to_external_id: 'C002',
        purchase_order_no: 'PO-7',
        expected_net_total: '165.00',
      }),
    ]);
    expect(header.planned.map(codes)).toEqual([
      { action: 'CREATE', errors: [], warnings: [] },
    ]);
    await run(tasks, [
      taskCells({
        complaint_text: 'Ölstand niedrig',
        work_instruction: 'Prüfen',
      }),
    ]);
    const lineRun = await run(lines, [
      partCells({
        external_id: 'L002',
        line_no: '20',
        payer_customer_external_id: 'C002',
        stock_state: 'ISSUED_BEFORE_CUTOVER',
        issued_quantity: '1.000',
      }),
      laborCells({ line_no: '10', payer_customer_external_id: 'C002' }),
      laborCells({
        external_id: 'L003',
        line_no: '30',
        line_kind: 'FEE',
        labor_operation_external_id: '',
        description: 'Fremdlackierung',
        unit: 'pcs',
        unit_price_net: '25.00',
        net_amount: '25.00',
        payer_customer_external_id: 'C002',
      }),
      textCells({ external_id: 'L004', line_no: '40' }),
    ]);
    expect(lineRun.planned.map(codes)).toEqual(
      Array.from({ length: 4 }, () => ({
        action: 'CREATE',
        errors: [],
        warnings: [],
      })),
    );

    const order = await loadOrder('O001');
    expect(order).toMatchObject({
      status: 'INTAKE',
      odometer: 10000,
      fuel_level: 50,
      reported_issue: 'Service',
      bill_to_customer_id: (await customers.mappings())[1].entity_id,
      customer_id: (await customers.mappings())[0].entity_id,
      vehicle_id: (await vehicles.mappings())[0].entity_id,
    });
    expect(order.order_number).not.toContain('OLD-W01');
    expect(order.notes).toContain('OLD-W01');
    expect(order.notes).toContain('Bestellnummer: PO-7');
    const [task] = order.tasks;
    expect(task).toMatchObject({
      title: 'Service',
      status: 'NOT_STARTED',
      cost_bearer: 'CUSTOMER',
      mechanic_notes:
        'Beanstandung: Ölstand niedrig\nArbeitsanweisung: Prüfen\nKunde wartet',
    });
    expect(
      task.line_items.map((line) => [
        line.type,
        line.item_no,
        line.quantity.toFixed(3),
        line.unit_price.toFixed(2),
        line.standard_aw?.toFixed(2) ?? null,
        line.part_execution_status,
      ]),
    ).toEqual([
      ['LABOR', 'TM-1000', '1.000', '100.00', '1.00', null],
      ['PART', 'FIL-1', '4.000', '10.00', null, 'PENDING_PICK'],
      ['FEE', 'FEE', '1.000', '25.00', null, null],
    ]);

    const detail = (await getOrder(order.id).expect(200)).body;
    expect(detail.legacy_ids).toEqual([
      { source_system: SOURCE, external_id: 'OLD-W01' },
    ]);
    expect(await orders.audits(header.job.id)).toHaveLength(1);
  });

  it('AUT-4623: WHEN the file names no payer THEN the imported order takes the payer stored on the car', async () => {
    const customerId = (await customers.mappings())[1].entity_id;
    const vehicleId = (await vehicles.mappings())[0].entity_id;
    await suite.prisma.vehicleParty.create({
      data: {
        ...tenant(),
        vehicle_id: vehicleId,
        customer_id: customerId,
        role: 'BILL_TO',
      },
    });

    await run(orders, [orderCells()]);

    expect(await loadOrder('O001')).toMatchObject({
      bill_to_customer_id: customerId,
    });
  });

  it('AUT-4623: WHEN the preview names the payer ACP would take THEN naming the ordering customer lets the three files in', async () => {
    const [alpha, beta] = [await customerId('C001'), await customerId('C002')];
    // Alpha has a default payer; the second car is leased to Alpha.
    await suite.prisma.customer.update({
      where: { id: alpha },
      data: { default_bill_to_customer_id: beta },
    });
    await suite.prisma.vehicleParty.create({
      data: {
        ...tenant(),
        vehicle_id: (await vehicles.mappings())[1].entity_id,
        customer_id: alpha,
        role: 'LEASING',
      },
    });
    const second = {
      external_id: 'O002',
      original_order_no: 'OLD-W02',
      customer_external_id: 'C002',
      vehicle_external_id: 'V002',
    };

    const unnamed = await orders.dryRun([orderCells(), orderCells(second)]);
    const planned = await orders.rowsOf(unnamed.id);
    expect(
      planned.map((row) =>
        row.warnings.map((issue) => [issue.code, issue.params]),
      ),
    ).toEqual([
      [['IMPORT_ORDER_PAYER_INFERRED', { payerName: 'Beta Leasing GmbH' }]],
      [['IMPORT_ORDER_PAYER_INFERRED', { payerName: 'Alpha GmbH' }]],
    ]);

    await run(orders, [
      orderCells({ bill_to_external_id: 'C001' }),
      orderCells({ ...second, bill_to_external_id: 'C002' }),
    ]);
    await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O002' }),
    ]);
    const lineRun = await run(lines, [
      laborCells(),
      laborCells({
        external_id: 'L002',
        task_external_id: 'T002',
        payer_customer_external_id: 'C002',
      }),
    ]);

    expect(lineRun.planned.map((row) => codes(row).errors)).toEqual([[], []]);
    for (const externalId of ['O001', 'O002']) {
      const order = await loadOrder(externalId);
      expect(order.bill_to_customer_id).toBeNull();
      expect(order.tasks[0].line_items).toHaveLength(1);
    }
  });

  it('WHEN parts were issued before the cutover THEN they count as issued and stock does not move', async () => {
    await run(orders, [orderCells({ expected_net_total: '80.00' })]);
    await run(tasks, [taskCells()]);
    const issued = { stock_state: 'ISSUED_BEFORE_CUTOVER' };
    await run(lines, [
      partCells({ ...issued, issued_quantity: '1.000' }),
      partCells({ ...issued, external_id: 'L002', line_no: '2' }),
    ]);

    const [partly, fully] = (await loadOrder('O001')).tasks[0].line_items;
    expect(partly.part_execution_status).toBe('PENDING_PICK');
    expect(fully.part_execution_status).toBe('CONSUMED');
    expect(
      [partly, fully].map((line) =>
        line.parts_reservations.map((slice) => [
          slice.kind,
          slice.status,
          slice.quantity.toFixed(3),
          slice.quantity_consumed.toFixed(3),
        ]),
      ),
    ).toEqual([
      [['ON_HAND', 'FULFILLED', '1.000', '1.000']],
      [['ON_HAND', 'FULFILLED', '4.000', '4.000']],
    ]);
    expect(
      await suite.prisma.inventoryTransaction.count({ where: tenant() }),
    ).toBe(0);
  });

  it('WHEN 1 of 4 parts was issued before the cutover THEN only the other 3 are picked, issued and booked', async () => {
    await run(orders, [orderCells({ expected_net_total: '40.00' })]);
    await run(tasks, [taskCells()]);
    await run(lines, [
      partCells({
        stock_state: 'ISSUED_BEFORE_CUTOVER',
        issued_quantity: '1.000',
      }),
    ]);
    const order = await loadOrder('O001');
    const [task] = order.tasks;
    const [line] = task.line_items;
    const { bin, tote } = await seedStock(order, 3);
    const post = (path: string, body?: object) =>
      request(suite.app.getHttpServer())
        .post(`/api/workshop/orders/${order.id}${path}`)
        .set('Authorization', `Bearer ${suite.token}`)
        .send(body);
    const pick = (quantity: number) =>
      post('/pick-parts', {
        destinationLocationId: tote.id,
        items: [{ workshopTaskLineItemId: line.id, quantity }],
      });
    const available = await request(suite.app.getHttpServer())
      .get(`/api/workshop/orders/${order.id}/pick-availability`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    expect(available.body.lines).toMatchObject([
      { workshopTaskLineItemId: line.id, remaining: '3', shortage: '0' },
    ]);
    expect((await pick(4)).status).toBeGreaterThanOrEqual(400);
    await pick(3).expect(201);
    await post(`/tasks/${task.id}/line-items/${line.id}/issue`).expect(200);

    const [done] = (await loadOrder('O001')).tasks[0].line_items;
    expect(done.part_execution_status).toBe('CONSUMED');
    const booked = await suite.prisma.inventoryTransaction.aggregate({
      where: { ...tenant(), type: 'WORKSHOP_CONSUMPTION' },
      _sum: { quantity: true },
    });
    expect(booked._sum.quantity?.toNumber()).toBe(-3);
    const left = await suite.prisma.inventoryStock.findFirstOrThrow({
      where: { ...tenant(), location_id: bin.id },
    });
    expect(left.quantity_on_hand.toNumber()).toBe(0);
  });

  it('WHEN the same files are imported again THEN nothing changes', async () => {
    const files = async () => [
      await run(orders, [orderCells()]),
      await run(tasks, [taskCells()]),
      await run(lines, [
        laborCells(),
        textCells({ external_id: 'L002', line_no: '2' }),
      ]),
    ];
    await files();
    const before = await loadOrder('O001');
    const repeated = await files();
    expect(
      repeated.flatMap(({ rows }) => rows.map((row) => row.action)),
    ).toEqual(['SKIP', 'SKIP', 'SKIP', 'SKIP']);
    expect(await loadOrder('O001')).toEqual(before);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(1);
  });

  it('takes over a second open order of a vehicle and warns about it in the preview (AUT-4395)', async () => {
    const start = instant(10, 8);
    const scheduled = {
      kind: 'SCHEDULED',
      source_status: 'PLANNED',
      odometer: '',
      fuel_level: '',
      planned_start_at: start,
      planned_end_at: instant(10, 10),
    };
    const first = await run(orders, [
      orderCells(),
      orderCells({ external_id: 'O002', original_order_no: 'OLD-W02' }),
      orderCells({
        ...scheduled,
        external_id: 'O003',
        vehicle_external_id: 'V002',
      }),
      orderCells({
        ...scheduled,
        external_id: 'O004',
        vehicle_external_id: 'V002',
        planned_end_at: '',
      }),
    ]);
    expect(first.planned.map(codes)).toEqual([
      { action: 'CREATE', errors: [], warnings: [] },
      {
        action: 'CREATE',
        errors: [],
        warnings: ['IMPORT_ORDER_SECOND_FOR_VEHICLE'],
      },
      { action: 'CREATE', errors: [], warnings: [] },
      {
        action: 'CREATE',
        errors: [],
        warnings: [
          'IMPORT_ORDER_SECOND_FOR_VEHICLE',
          'IMPORT_ORDER_END_ESTIMATED',
        ],
      },
    ]);
    // Both orders of a vehicle are in ACP as they are, none merged.
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(4);
    expect((await loadOrder('O001')).id).not.toBe((await loadOrder('O002')).id);
    const appointment = await loadOrder('O003');
    expect(appointment.status).toBe('SCHEDULED');
    expect(appointment.scheduled_start_at).toEqual(new Date(start));
    expect(appointment.scheduled_end_at).toEqual(new Date(instant(10, 10)));
    expect(appointment.odometer).toBeNull();

    const later = await orders.dryRun([orderCells({ external_id: 'O005' })]);
    expect((await orders.rowsOf(later.id)).map(codes)).toEqual([
      {
        action: 'CREATE',
        errors: [],
        warnings: [
          'IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER',
          'IMPORT_ORDER_VEHICLE_HAS_EMPTY_ORDER',
        ],
      },
    ]);
  });

  it('leaves out partly invoiced orders and quotes together with their rows', async () => {
    const header = await run(orders, [
      orderCells({ partially_invoiced: 'true' }),
      orderCells({
        external_id: 'O002',
        kind: 'QUOTE',
        vehicle_external_id: 'V002',
      }),
    ]);
    expect(header.rows.map(codes)).toEqual([
      {
        action: 'SKIP',
        errors: [],
        warnings: ['IMPORT_ORDER_PARTIALLY_INVOICED'],
      },
      { action: 'SKIP', errors: [], warnings: ['IMPORT_ORDER_QUOTE_SKIPPED'] },
    ]);
    const children = await run(tasks, [
      taskCells(),
      taskCells({ external_id: 'T002', order_external_id: 'O404' }),
    ]);
    expect(children.rows.map(codes)).toEqual([
      {
        action: 'SKIP',
        errors: [],
        warnings: ['IMPORT_ORDER_PARENT_EXCLUDED'],
      },
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_PARENT_NOT_IMPORTED'],
        warnings: [],
      },
    ]);
    const lineRun = await run(lines, [laborCells()]);
    expect(lineRun.rows.map(codes)).toEqual([
      {
        action: 'SKIP',
        errors: [],
        warnings: ['IMPORT_ORDER_PARENT_EXCLUDED'],
      },
    ]);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(0);
  });

  it('takes over recent quotes as a draft estimate when asked to', async () => {
    const quote = { kind: 'QUOTE', odometer: '', fuel_level: '' };
    const { rows } = await run(
      orders,
      [
        orderCells({ ...quote, original_order_date: pastDay(40) }),
        orderCells({
          ...quote,
          original_order_date: pastDay(20),
          external_id: 'O002',
          vehicle_external_id: 'V002',
        }),
      ],
      {
        open_order_quotes: 'draft_estimate',
        open_order_quotes_from: pastDay(30),
      },
    );
    expect(rows.map((row) => row.action)).toEqual(['SKIP', 'CREATE']);
    const order = await loadOrder('O002');
    expect(order.estimates).toHaveLength(1);
    expect(order.estimates[0].versions.map((v) => v.status)).toEqual(['DRAFT']);
  });

  it('refuses rows ACP cannot take over and warns about data that stops the invoice', async () => {
    await suite.prisma.customer.updateMany({
      where: { ...tenant(), company_name: 'Beta Leasing GmbH' },
      data: { block_level: 'ALL' },
    });
    // AUT-4624: C001 is only blocked for invoicing, so as a bill-to it warns.
    const invoicingBlocked = (await customers.mappings())[0].entity_id;
    await suite.prisma.customer.update({
      where: { id: invoicingBlocked },
      data: { block_level: 'INVOICING' },
    });
    const { rows } = await run(orders, [
      orderCells({ customer_external_id: '' }),
      orderCells({ external_id: 'O002', customer_external_id: 'C002' }),
      orderCells({ external_id: 'O003', vehicle_external_id: '' }),
      orderCells({ external_id: 'O004', vehicle_external_id: 'V404' }),
      orderCells({ external_id: 'O005', vin_snapshot: 'OTHERVIN000000001' }),
      orderCells({ external_id: 'O006', site_code: 'S404' }),
      orderCells({
        external_id: 'O007',
        customer_external_id: 'C003',
        bill_to_external_id: 'C001',
        odometer: '',
        fuel_level: '',
      }),
      orderCells({
        external_id: 'O008',
        customer_external_id: 'C003',
        bill_to_external_id: 'C002',
      }),
    ]);
    expect(rows.map(codes)).toEqual([
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_CUSTOMER_MISSING'],
        warnings: [],
      },
      { action: 'ERROR', errors: ['CUSTOMER_BLOCKED_ORDERS'], warnings: [] },
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_VEHICLE_MISSING'],
        warnings: [],
      },
      { action: 'ERROR', errors: ['IMPORT_UNKNOWN_VEHICLE'], warnings: [] },
      { action: 'ERROR', errors: ['IMPORT_ORDER_VIN_MISMATCH'], warnings: [] },
      { action: 'ERROR', errors: ['IMPORT_ORDER_SITE_UNKNOWN'], warnings: [] },
      {
        action: 'CREATE',
        errors: [],
        warnings: [
          'IMPORT_ORDER_INTAKE_VALUES_MISSING',
          'CUSTOMER_IDENTITY_INCOMPLETE',
          'CUSTOMER_BLOCKED_INVOICING',
        ],
      },
      { action: 'ERROR', errors: ['CUSTOMER_BLOCKED_ORDERS'], warnings: [] },
    ]);
    expect(await loadOrder('O007')).toMatchObject({
      odometer: 9000,
      fuel_level: null,
    });
  });

  it('WHEN a file has a deduction line THEN it is imported as a deduction the customer pays', async () => {
    await run(orders, [orderCells({ expected_net_total: '80.00' })]);
    await run(tasks, [taskCells()]);
    const lineRun = await run(
      lines,
      csv(LINE_HEADERS, [
        laborCells(),
        laborCells({
          external_id: 'L002',
          line_no: '2',
          line_kind: 'FEE',
          labor_operation_external_id: '',
          description: 'Bonuskarte',
          unit: 'pcs',
          unit_price_net: '-20.00',
          net_amount: '-20.00',
        }),
      ]),
    );
    expect(lineRun.rows.map((row) => [row.action, row.errors])).toEqual([
      ['CREATE', []],
      ['CREATE', []],
    ]);

    const order = await loadOrder('O001');
    const deduction = order.tasks[0].line_items.find((l) => l.type === 'FEE');
    expect({
      unitPrice: deduction?.unit_price.toFixed(2),
      reason: deduction?.deduction_reason,
      bearer: deduction?.cost_bearer,
    }).toEqual({
      unitPrice: '-20.00',
      reason: 'Bonuskarte',
      bearer: 'CUSTOMER',
    });
  });

  it('imports no line of an order while one of them is refused, says which one, and lists the order as empty', async () => {
    await run(orders, [
      orderCells({ expected_net_total: '130.00' }),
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
    const good = [
      laborCells({ labor_operation_external_id: 'OP404' }),
      partCells({
        external_id: 'L002',
        line_no: '2',
        part_external_id: 'P404',
        vat_code: 'REDUCED',
      }),
    ];
    const other = laborCells({ external_id: 'L009', task_external_id: 'T002' });
    const refused = await run(
      lines,
      csv(LINE_HEADERS, [
        ...good,
        partCells({
          external_id: 'L003',
          line_no: '3',
          quantity: '-1.000',
          net_amount: '-10.00',
        }),
        other,
      ]),
    );
    expect(
      refused.rows.map((row) => [row.action, row.errors.map((e) => e.code)]),
    ).toEqual([
      ['ERROR', ['IMPORT_ORDER_SIBLING_REFUSED']],
      ['ERROR', ['IMPORT_ORDER_SIBLING_REFUSED']],
      ['ERROR', ['IMPORT_ORDER_LINE_NEGATIVE']],
      ['CREATE', []],
    ]);
    expect(refused.rows[0].errors[0].params).toEqual({
      row: '3',
      line: 'L003',
    });
    expect((await loadOrder('O001')).tasks[0].line_items).toEqual([]);
    expect((await loadOrder('O002')).tasks[0].line_items).toHaveLength(1);
    expect(refused.job.totals?.open_orders).toMatchObject({
      checked: 2,
      differing: 1,
      orders: [
        {
          external_id: 'O001',
          expected_net: '130.00',
          planned_net: '0.00',
          task_count: 1,
          line_count: 0,
        },
      ],
    });

    const corrected = await run(lines, [...good, other]);
    expect(corrected.rows.map(codes)).toEqual([
      {
        action: 'CREATE',
        errors: [],
        warnings: ['IMPORT_ORDER_LINE_FREE_TEXT'],
      },
      {
        action: 'CREATE',
        errors: [],
        warnings: [
          'IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN',
          'IMPORT_ORDER_LINE_FREE_TEXT',
        ],
      },
      { action: 'SKIP', errors: [], warnings: [] },
    ]);
    const [labor, part] = (await loadOrder('O001')).tasks[0].line_items;
    expect(labor).toMatchObject({ item_no: 'OP404', labor_operation_id: null });
    expect(part).toMatchObject({
      item_no: 'P404',
      catalog_item_id: null,
      part_execution_status: null,
    });
  });

  it('merges a goodwill split into one line and needs split invoicing for it', async () => {
    const split = {
      net_amount: '50.00',
      allocation_group_external_id: 'G001',
      allocation_basis_points: '5000',
    };
    const goodwill = [
      laborCells(split),
      laborCells({
        ...split,
        external_id: 'L002',
        line_no: '2',
        cost_bearer: 'GOODWILL',
        payer_customer_external_id: 'C002',
      }),
    ];
    await run(orders, [orderCells()]);
    await run(tasks, [taskCells()]);
    const off = await lines.dryRun(goodwill);
    expect((await lines.rowsOf(off.id)).map(codes)).toEqual([
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_SPLIT_UNSUPPORTED'],
        warnings: [],
      },
      {
        action: 'ERROR',
        errors: ['SPLIT_INVOICING_DISABLED'],
        warnings: ['COST_BEARER_PAYER_MISSING'],
      },
    ]);

    await suite.prisma.financeSettings.updateMany({
      where: tenant(),
      data: { split_invoicing_enabled: true },
    });
    await suite.prisma.costBearerPayer.create({
      data: {
        ...tenant(),
        cost_bearer: 'GOODWILL',
        payer_customer_id: (await customers.mappings())[1].entity_id,
      },
    });
    const on = await run(lines, goodwill);
    expect(on.planned.map(codes)).toEqual([
      { action: 'CREATE', errors: [], warnings: [] },
      { action: 'SKIP', errors: [], warnings: ['IMPORT_ORDER_SPLIT_MERGED'] },
    ]);
    const merged = (await loadOrder('O001')).tasks[0].line_items;
    expect(merged).toHaveLength(1);
    expect(merged[0].cost_bearer).toBe('GOODWILL');
    expect(merged[0].customer_share_pct?.toFixed(2)).toBe('50.00');
    const again = await run(lines, goodwill);
    expect(again.rows.map((row) => row.action)).toEqual(['SKIP', 'SKIP']);
  });

  it('plans and applies the fixture files', async () => {
    const dir = join(process.cwd(), 'test/fixtures/migration-csv-v1');
    // The planner refuses an appointment far in the past, so its day moves with the clock.
    const fixture = (name: string) =>
      Buffer.from(
        readFileSync(join(dir, name), 'utf8').replaceAll(
          FIXTURE_APPOINTMENT_DAY,
          instant(10, 8).slice(0, 10),
        ),
      );
    const upload = async (name: string, headers: string[]) => {
      const response = await request(suite.app.getHttpServer())
        .post('/api/imports')
        .set('Authorization', `Bearer ${suite.token}`)
        .field('entityType', 'OPEN_WORKSHOP_ORDER')
        .field('sourceSystem', SOURCE)
        .field(
          'mapping',
          JSON.stringify(Object.fromEntries(headers.map((h) => [h, h]))),
        )
        .attach('file', fixture(name), name)
        .expect(201);
      const planned = await orders.rowsOf(response.body.id);
      await orders.applyJob(response.body.id);
      return planned.map((row) => row.action);
    };
    await run(customers, [
      { external_id: 'cust-001', type: 'COMPANY', company_name: 'Fixture One' },
      { external_id: 'cust-002', type: 'COMPANY', company_name: 'Fixture Two' },
    ]);
    await run(
      vehicles,
      [
        ['veh-001', '1M8GDM9AXKP042788'],
        ['veh-002', '1HGCM82633A004352'],
      ].map(([external_id, vin]) => ({
        external_id,
        vin,
        make: 'Testmarke',
        model: 'Modell B',
        year: '2021',
      })),
    );
    expect(await upload('open_orders.csv', ORDER_HEADERS)).toEqual([
      'CREATE',
      'CREATE',
      'SKIP',
      'SKIP',
      // AUT-4395: the second open order of veh-001 is taken over too.
      'CREATE',
    ]);
    expect(await upload('open_order_tasks.csv', TASK_HEADERS)).toEqual([
      'CREATE',
      'CREATE',
      'SKIP',
      'SKIP',
      'CREATE',
    ]);
    expect(await upload('open_order_lines.csv', LINE_HEADERS)).toEqual([
      'CREATE',
      'CREATE',
      'CREATE',
      'CREATE',
      'SKIP',
      'SKIP',
      'CREATE',
    ]);
    expect(await suite.prisma.workshopOrder.count({ where: tenant() })).toBe(3);
  });

  it('keeps jobs, orders and references inside the tenant', async () => {
    const { job } = await run(orders, [orderCells()]);
    await orders.expectHidden(job.id, suite.otherToken);
    await getOrder(await entityId('O001'), suite.otherToken).expect(404);
    const foreign = await orders.dryRun([orderCells()], {}, suite.otherToken);
    expect(
      (await orders.rowsOf(foreign.id, suite.otherToken)).map(codes),
    ).toEqual([
      {
        action: 'ERROR',
        errors: ['IMPORT_UNKNOWN_CUSTOMER', 'IMPORT_UNKNOWN_VEHICLE'],
        warnings: [],
      },
    ]);
    const foreignTask = await tasks.dryRun([taskCells()], {}, suite.otherToken);
    expect(
      (await tasks.rowsOf(foreignTask.id, suite.otherToken)).map(codes),
    ).toEqual([
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_PARENT_REFUSED'],
        warnings: [],
      },
    ]);
    await orders.expectForbidden(job.id, [orderCells()], 'SALES');
  });
});
