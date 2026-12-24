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

describe('VAT rate of imported workshop lines (AUT-631, AUT-4368, e2e)', () => {
  const {
    suite,
    orders,
    tasks,
    lines,
    tenant,
    run,
    loadOrder,
    configurePayers,
  } = setupOpenOrderImportSuite('aut631-tax');

  const created = (...warnings: string[]) => ({
    action: 'CREATE',
    errors: [],
    warnings,
  });

  /** Labor at 100.00 net, one hour, so the tax of a line equals its rate. */
  const line = (no: number, vat_code: string, cells = {}) =>
    laborCells({
      external_id: `L00${no}`,
      line_no: String(no),
      vat_code,
      ...cells,
    });

  async function seedOrder(country_iso: 'AT' | 'DE', net: string) {
    await seedReadySellerAndAccountingProfile(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    await setCountry(country_iso);
    await run(orders, [orderCells({ expected_net_total: net })]);
    await run(tasks, [taskCells()]);
  }

  const setCountry = (country_iso: 'AT' | 'DE') =>
    suite.prisma.legalEntity.updateMany({
      where: tenant(),
      data: { country_iso },
    });

  /** Puts every part into a revenue group with this rate, which ACP proposes for a line without one. */
  async function usePartGroup(tax_rate: number) {
    const group = await suite.prisma.revenueGroup.create({
      data: { ...tenant(), name: 'Reduced', tax_rate, account_number: '4010' },
    });
    await suite.prisma.catalogItem.updateMany({
      where: tenant(),
      data: { revenue_group_id: group.id },
    });
  }

  const storedLines = async () => (await loadOrder('O001')).tasks[0].line_items;
  const storedRates = async () =>
    (await storedLines()).map((item) => [
      item.tax_rate?.toFixed(2),
      item.tax_reason,
    ]);

  const send = (method: 'post' | 'patch', path: string, body: object) =>
    request(suite.app.getHttpServer())
      [method](`/api/${path}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send(body);

  async function finishWork() {
    const order = await loadOrder('O001');
    await send(
      'patch',
      `workshop/orders/${order.id}/tasks/${order.tasks[0].id}`,
      {
        status: 'DONE',
      },
    ).expect(200);
    return order.id;
  }

  const draftInvoices = (workshopOrderId: string) =>
    send('post', 'invoices/drafts', { workshopOrderId });

  const billed = async () =>
    (
      await suite.prisma.invoice.findMany({
        where: tenant(),
        orderBy: { cost_bearer: 'asc' },
      })
    ).map((invoice) => [
      invoice.cost_bearer,
      Number(invoice.total_net),
      Number(invoice.total_tax),
      Number(invoice.total_gross),
    ]);

  it('bills every line at the rate of its code, and one with 0 % only once it has a reason', async () => {
    await seedOrder('DE', '400.00');
    const rows = [
      line(1, 'DE_VAT19'),
      line(2, 'DE_VAT7'),
      line(3, 'DE_VAT0'),
      line(4, 'DE_CORE_VAT19'),
    ];
    const { planned, applied } = await run(lines, rows);
    expect(planned.map(codes)).toEqual([
      created(),
      created(),
      created('IMPORT_ORDER_LINE_ZERO_RATE'),
      created('IMPORT_ORDER_LINE_CORE_TAX'),
    ]);
    // The check compares net amounts, so the rates make no difference to it.
    expect(applied.totals?.open_orders).toMatchObject({
      checked: 1,
      differing: 0,
    });
    expect(await storedRates()).toEqual([
      ['19.00', null],
      ['7.00', null],
      ['0.00', null],
      ['19.00', null],
    ]);

    const orderId = await finishWork();
    const refused = await draftInvoices(orderId);
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('WORKSHOP_ZERO_RATE_REASON_REQUIRED');
    const exempt = (await storedLines())[2];
    await suite.prisma.workshopTaskLineItem.update({
      where: { id: exempt.id },
      data: { tax_reason: 'Synthetic reason' },
    });
    expect((await draftInvoices(orderId)).status).toBe(201);
    expect(await billed()).toEqual([['CUSTOMER', 400, 45, 445]]);
  });

  it.each([
    ['AT', 'VAT20', 10, '20.00', []],
    ['AT', 'VAT10', 10, '10.00', []],
    ['AT', 'OTHER', 10, '10.00', ['IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN']],
    ['DE', 'VAT19', 7, '19.00', []],
    ['DE', 'OTHER', 7, '7.00', ['IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN']],
  ] as const)(
    'stores for a site in %s and code %s, with a part in a revenue group of %i %%, the rate %s',
    async (country, vat_code, groupRate, stored, warnings) => {
      await seedOrder(country, '40.00');
      await usePartGroup(groupRate);
      const { planned } = await run(lines, [partCells({ vat_code })]);
      expect(planned.map(codes)).toEqual([created(...warnings)]);
      const [item] = await storedLines();
      expect(item.catalog_item_id).not.toBeNull();
      expect(item.tax_rate?.toFixed(2)).toBe(stored);
    },
  );

  it.each([
    ['VAT20', 'IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED'],
    ['', 'IMPORT_VALUE_INVALID'],
  ])(
    'refuses code "%s" at a site in Germany instead of storing another rate',
    async (vat_code, error) => {
      await seedOrder('DE', '40.00');
      await usePartGroup(7);
      const { planned } = await run(lines, [partCells({ vat_code })]);
      expect(planned.map(codes)).toEqual([
        { action: 'ERROR', errors: [error], warnings: [] },
      ]);
      expect(await storedLines()).toEqual([]);
    },
  );

  it('refuses an order with a rate its country does not have, until the option names another one', async () => {
    await seedOrder('DE', '300.00');
    const rows = [line(1, 'DE_VAT16'), line(2, 'EXEMPT'), line(3, 'DE_VAT19')];
    const first = await run(lines, rows);
    expect(first.planned.map(codes)).toEqual([
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED'],
        warnings: [],
      },
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_SIBLING_REFUSED'],
        warnings: ['IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN'],
      },
      {
        action: 'ERROR',
        errors: ['IMPORT_ORDER_SIBLING_REFUSED'],
        warnings: [],
      },
    ]);
    expect(await storedLines()).toEqual([]);

    const option = { open_order_tax_codes: { DE_VAT16: 19, EXEMPT: 0 } };
    const second = await run(lines, rows, option);
    expect(second.planned.map(codes)).toEqual([
      created(),
      created('IMPORT_ORDER_LINE_ZERO_RATE'),
      created(),
    ]);
    expect((await storedRates()).map(([rate]) => rate)).toEqual([
      '19.00',
      '0.00',
      '19.00',
    ]);
  });

  it('leaves an unknown code to ACP and never changes the rate of a line on a second import', async () => {
    await seedOrder('AT', '200.00');
    const rows = [line(1, 'OTHER'), line(2, 'VAT13')];
    const { planned } = await run(lines, rows);
    expect(planned.map(codes)).toEqual([
      created('IMPORT_ORDER_LINE_TAX_CODE_UNKNOWN'),
      created(),
    ]);
    expect((await storedRates()).map(([rate]) => rate)).toEqual([
      '20.00',
      '13.00',
    ]);
    await suite.prisma.workshopTaskLineItem.updateMany({
      where: { ...tenant(), tax_rate: 13 },
      data: { tax_rate: 10 },
    });
    const again = await run(lines, rows, { update_existing: true });
    expect(again.rows.map(({ action }) => action)).toEqual(['SKIP', 'SKIP']);
    expect((await storedRates()).map(([rate]) => rate)).toEqual([
      '20.00',
      '10.00',
    ]);
  });

  it('bills each payer at the rate of the line, also both sides of a goodwill split', async () => {
    await configurePayers();
    await seedOrder('AT', '300.00');
    const share = {
      quantity: '1.000',
      unit_price_net: '100.00',
      net_amount: '50.00',
      allocation_group_external_id: 'G001',
      allocation_basis_points: '5000',
      part_external_id: 'P404',
      vat_code: 'AT_VAT10',
    };
    const { planned } = await run(lines, [
      line(1, 'AT_VAT20'),
      partCells({
        external_id: 'L002',
        line_no: '2',
        quantity: '1.000',
        unit_price_net: '100.00',
        net_amount: '100.00',
        part_external_id: 'P404',
        vat_code: 'AT_VAT13',
        cost_bearer: 'WARRANTY',
        payer_customer_external_id: 'C002',
      }),
      partCells({ ...share, external_id: 'L003', line_no: '3' }),
      partCells({
        ...share,
        external_id: 'L004',
        line_no: '4',
        cost_bearer: 'GOODWILL',
        payer_customer_external_id: 'C002',
      }),
    ]);
    expect(planned.map(({ action }) => action)).toEqual([
      'CREATE',
      'CREATE',
      'CREATE',
      'SKIP',
    ]);
    expect((await draftInvoices(await finishWork())).status).toBe(201);
    expect(await billed()).toEqual([
      ['CUSTOMER', 150, 25, 175],
      ['WARRANTY', 100, 13, 113],
      ['GOODWILL', 50, 5, 55],
    ]);
  });

  it('refuses the lines when the company moved to a country without the rate after the preview', async () => {
    await seedOrder('AT', '100.00');
    const rows = [line(1, 'VAT13')];
    const job = await lines.dryRun(rows);
    expect((await lines.rowsOf(job.id)).map(codes)).toEqual([created()]);
    await setCountry('DE');
    await lines.applyJob(job.id);
    const [row] = await lines.rowsOf(job.id);
    expect(row.errors).toMatchObject([
      {
        code: 'IMPORT_ORDER_LINE_TAX_RATE_NOT_ALLOWED',
        params: { taxCode: 'VAT13', rate: '13', allowedRates: '19, 7, 0' },
      },
    ]);
    expect(await storedLines()).toEqual([]);
  });
});
