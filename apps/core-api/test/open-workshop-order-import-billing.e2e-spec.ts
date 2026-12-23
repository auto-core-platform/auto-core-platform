import { randomUUID } from 'node:crypto';
import request from 'supertest';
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
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

describe('Billing an imported workshop order in rounds (AUT-631, AUT-4049, e2e)', () => {
  const originalWriterFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  beforeAll(() => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
  });

  afterAll(() => {
    if (originalWriterFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = originalWriterFlag;
    }
  });

  const {
    suite,
    orders,
    tasks,
    lines,
    tenant,
    run,
    loadOrder,
    seedStock,
    cancel,
  } = setupOpenOrderImportSuite('aut631-billing');

  const send = (method: 'post' | 'patch', path: string, body: object = {}) =>
    request(suite.app.getHttpServer())
      [method](`/api/${path}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send(body);

  async function api(...call: Parameters<typeof send>) {
    const [method, path] = call;
    const response = await send(...call);
    expect([path, response.status, response.body.code]).toEqual([
      path,
      method === 'post' ? expect.any(Number) : 200,
      undefined,
    ]);
    return response.body;
  }

  const setTask = async (status: 'DONE' | 'IN_PROGRESS' | 'NOT_STARTED') => {
    const { id, tasks: list } = await loadOrder('O001');
    await api('patch', `workshop/orders/${id}/tasks/${list[0].id}`, { status });
  };

  async function issueInvoice(orderId: string) {
    const draft = await api(
      'post',
      `workshop/orders/${orderId}/create-invoice`,
    );
    return api('patch', `invoices/${draft.id}/issue`);
  }

  async function creditInFull(invoiceId: string) {
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { ...tenant(), id: invoiceId },
    });
    const draft = await api('post', `invoices/${invoiceId}/credit-notes`, {
      mode: 'FULL',
      reason: 'Synthetic',
      date: invoice.date_day.toISOString().slice(0, 10),
    });
    await api('post', `credit-notes/${draft.id}/finalize`, {
      expectedVersion: draft.version,
      idempotencyKey: randomUUID(),
    });
  }

  const stock = async () => ({
    bookings: await suite.prisma.inventoryTransaction.count({
      where: tenant(),
    }),
    onHand: (
      await suite.prisma.inventoryStock.findMany({ where: tenant() })
    ).map((row) => Number(row.quantity_on_hand)),
  });

  const lineFile = [
    partCells({ stock_state: 'ISSUED_BEFORE_CUTOVER' }),
    laborCells({ external_id: 'L002', line_no: '2' }),
  ];

  beforeEach(async () => {
    await seedReadySellerAndAccountingProfile(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    await run(orders, [orderCells({ expected_net_total: '140.00' })]);
    await run(tasks, [taskCells()]);
    await run(lines, lineFile);
  });

  it('bills a part issued before the cutover again after a full credit note, without a stock booking', async () => {
    const order = await loadOrder('O001');
    await seedStock(order, 10);
    await setTask('DONE');
    const first = await issueInvoice(order.id);
    expect(Number(first.total_net)).toBe(140);
    await creditInFull(first.id);
    expect(await loadOrder('O001')).toMatchObject({
      status: 'COMPLETED',
      billing_round: 1,
    });
    const second = await issueInvoice(order.id);
    expect(second.id).not.toBe(first.id);
    expect(Number(second.total_net)).toBe(140);
    expect(await stock()).toEqual({ bookings: 0, onHand: [10] });
  });

  it('does not bill imported lines a second time on a supplementary invoice', async () => {
    const { id } = await loadOrder('O001');
    await setTask('DONE');
    await issueInvoice(id);
    await api('post', `workshop/orders/${id}/supplementary-billing`);
    const refused = await send('post', `workshop/orders/${id}/create-invoice`);
    expect(refused.body.code).toBe('WORKSHOP_ORDER_NOTHING_NEW_TO_BILL');
  });

  it('takes an order that has an invoice for begun, also when it was reopened and set back to intake', async () => {
    const { id } = await loadOrder('O001');
    await setTask('DONE');
    await creditInFull((await issueInvoice(id)).id);
    await setTask('IN_PROGRESS');
    await setTask('NOT_STARTED');
    expect((await loadOrder('O001')).status).toBe('INTAKE');

    const skipped = { action: 'SKIP', errors: [], warnings: [] };
    const notOpen = {
      action: 'ERROR',
      errors: ['IMPORT_ORDER_NOT_OPEN'],
      warnings: [],
    };
    const option = { open_order_reimport_cancelled: true };
    const { planned, applied } = await run(
      lines,
      [...lineFile, laborCells({ external_id: 'L003', line_no: '3' })],
      option,
    );
    expect(planned.map(codes)).toEqual([skipped, skipped, notOpen]);
    expect(applied.totals?.open_orders).toMatchObject({
      checked: 0,
      orders: [],
    });

    // It cannot be cancelled any more, so it is never imported a second time.
    expect((await cancel(id)).body.code).toBe('WORKSHOP_ORDER_NOT_CANCELLABLE');
    const again = await run(orders, [orderCells()], option);
    expect(again.planned.map(codes)).toEqual([skipped]);
  });
});
