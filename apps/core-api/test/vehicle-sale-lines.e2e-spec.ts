import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';
import { WeeklyReportDataService } from '../src/reports/weekly-report/weekly-report-data.service.js';
import { runWithTenantContext } from './tenant-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

/** AUT-4545: accessories, fitting, transfer and discount on a standard-VAT vehicle sale. */
describe('Vehicle sale positions (e2e)', () => {
  const suite = useVehicleStockSuite();
  const bearers: Record<string, string> = {};
  let sold = 0;

  beforeAll(async () => {
    const { basePrisma, prisma, tenantId, legalEntityId } = suite;
    // The acceptance cases of the spec are German ones: 19 % VAT.
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
      includeVehicleMargin: true,
    });
    await prisma.legalEntity.updateMany({
      where: { id: legalEntityId, tenant_id: tenantId },
      data: { country_iso: 'DE' },
    });
    const owner = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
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
        owner.active_site_id as string,
        role,
      )}`;
    }
  });

  const call = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    url: string,
    body?: object,
    bearer = `Bearer ${suite.authToken}`,
  ) => {
    const req = request(suite.app.getHttpServer())
      [method](url)
      .set('Authorization', bearer);
    return body ? req.send(body) : req;
  };

  /** A draft sale of a freshly bought car that is invoiced with standard VAT. */
  async function draftSale(price: number) {
    sold += 1;
    const { received } = await suite.createAndReceive({
      vin: vin(`LN${100 + sold}`),
      sellerType: 'VENDOR',
      price: 12000,
      extra: { tax_basis: 'VAT_SHOWN' },
    });
    const created = await call('post', '/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: price,
    }).expect(201);
    return created.body.id as string;
  }

  type Line = { id: string | null; line_type: string; total_gross: string };

  const read = async (saleId: string) =>
    (await call('get', `/api/vehicle-sales/${saleId}`).expect(200)).body as {
      sale_price: string;
      total_gross: string;
      lines: Line[];
    };

  const addLine = async (saleId: string, body: object) =>
    (await call('post', `/api/vehicle-sales/${saleId}/lines`, body).expect(201))
      .body as { sale_price: string; total_gross: string; lines: Line[] };

  const accessory = {
    line_type: 'ACCESSORY',
    description: 'Winter wheels',
    unit_price_gross: 595,
  };

  const finalize = async (saleId: string) => {
    const { invoice } = (
      await call('post', `/api/vehicle-sales/${saleId}/finalize`).expect(
        (res) => {
          if (res.status !== 201) throw new Error(JSON.stringify(res.body));
        },
      )
    ).body;
    const stored = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id as string, tenant_id: suite.tenantId },
      include: { items: { orderBy: { position: 'asc' } } },
    });
    const totals = stored.snapshot as {
      total_net: string;
      total_tax: string;
      total_gross: string;
    };
    return { invoice: stored, totals };
  };

  it('case 1: a sale without stored positions reads and invoices as the car alone', async () => {
    const saleId = await draftSale(15000);
    await suite.prisma.vehicleSaleLine.deleteMany({
      where: { vehicle_sale_id: saleId, tenant_id: suite.tenantId },
    });
    await suite.prisma.vehicleSale.updateMany({
      where: { id: saleId, tenant_id: suite.tenantId },
      data: { total_gross: null },
    });
    const sale = await read(saleId);
    expect(sale.lines).toEqual([
      expect.objectContaining({
        id: null,
        line_type: 'VEHICLE',
        total_gross: '15000',
      }),
    ]);
    expect(sale.total_gross).toBe('15000');
    const { invoice, totals } = await finalize(saleId);
    expect(invoice.items).toHaveLength(1);
    expect(invoice.total_gross.toFixed(2)).toBe('15000.00');
    expect(invoice.items[0].line_discount_gross).toBeNull();
    expect(totals.total_gross).toBe('15000.00');
  });

  it('cases 2 and 3: invoices accessory, fitting and discount once and credits the accessory alone', async () => {
    const saleId = await draftSale(30000);
    await addLine(saleId, accessory);
    await addLine(saleId, {
      line_type: 'FITTING',
      description: 'Fitting',
      unit_price_gross: 119,
    });
    const sale = await addLine(saleId, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 500,
    });
    expect(Number(sale.sale_price)).toBe(30214);
    expect(Number(sale.total_gross)).toBe(30214);

    const { invoice, totals } = await finalize(saleId);
    expect(invoice.items).toHaveLength(3);
    expect(invoice.items[0].line_discount_value?.toFixed(2)).toBe('420.17');
    expect(invoice.items[0].line_discount_gross?.toFixed(2)).toBe('500.00');
    expect(invoice.total_net.toFixed(2)).toBe('25389.91');
    expect(invoice.total_tax.toFixed(2)).toBe('4824.08');
    expect(invoice.total_gross.toFixed(2)).toBe('30214.00');
    expect(totals).toMatchObject({
      total_net: '25389.91',
      total_tax: '4824.08',
      total_gross: '30214.00',
    });

    const item = invoice.items[1];
    const date = invoice.date.toISOString().slice(0, 10);
    const credit = await call(
      'post',
      `/api/invoices/${invoice.id}/credit-notes`,
      {
        date,
        reason: 'Zubehör zurück',
        mode: 'PARTIAL',
        lines: [{ originalItemId: item.id, quantity: '1' }],
      },
    ).expect(201);
    expect(Number(credit.body.totalGross)).toBe(595);
    expect(Number(credit.body.totalTax)).toBe(95);
  });

  it('case 4: a gross discount on the car keeps the agreed total without a cent left over', async () => {
    const saleId = await draftSale(30000);
    await addLine(saleId, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 340,
    });
    const { invoice, totals } = await finalize(saleId);
    expect(invoice.total_gross.toFixed(2)).toBe('29660.00');
    expect(invoice.total_net.toFixed(2)).toBe('24924.37');
    expect(invoice.total_tax.toFixed(2)).toBe('4735.63');
    expect(totals).toMatchObject({
      total_net: '24924.37',
      total_tax: '4735.63',
      total_gross: '29660.00',
    });
  });

  it('case 11: an old page that still sends the sale price changes nothing', async () => {
    const saleId = await draftSale(15000);
    await addLine(saleId, accessory);
    const refused = await call('patch', `/api/vehicle-sales/${saleId}`, {
      sale_price: 15000,
    }).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_PRICE_FROM_LINES');
    expect(Number((await read(saleId)).sale_price)).toBe(15595);
  });

  it('case 12: with only the car, a new price changes the car position too', async () => {
    const saleId = await draftSale(15000);
    await call('patch', `/api/vehicle-sales/${saleId}`, {
      sale_price: 14000,
    }).expect(200);
    const sale = await read(saleId);
    expect(Number(sale.sale_price)).toBe(14000);
    expect(sale.lines.map((line) => Number(line.total_gross))).toEqual([14000]);
  });

  it('case 13: refuses a position change that brings the price under the trade-in', async () => {
    const saleId = await draftSale(5200);
    // Any registration some years back.
    const tradedCarRegistration = new Date(Date.now() - 3650 * 86_400_000);
    await call('put', `/api/vehicle-sales/${saleId}/trade-in`, {
      vin: vin('TRADE'),
      make: 'Skoda',
      model: 'Octavia',
      year: tradedCarRegistration.getUTCFullYear(),
      mileage: 98000,
      first_registration_date: tradedCarRegistration.toISOString().slice(0, 10),
      allowance: 5000,
    }).expect((res) => {
      if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    });
    await call('post', `/api/vehicle-sales/${saleId}/lines`, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 300,
    }).expect(422);
    const sale = await read(saleId);
    expect(Number(sale.sale_price)).toBe(5200);
    expect(sale.lines).toHaveLength(1);
  });

  it('keeps one vehicle position and refuses a discount above its position', async () => {
    const saleId = await draftSale(15000);
    await call('post', `/api/vehicle-sales/${saleId}/lines`, {
      ...accessory,
      line_type: 'VEHICLE',
    }).expect(400);
    const sale = await read(saleId);
    await call(
      'delete',
      `/api/vehicle-sales/${saleId}/lines/${sale.lines[0].id}`,
    ).expect(422);
    const refused = await call('post', `/api/vehicle-sales/${saleId}/lines`, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 15000.01,
    }).expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_DISCOUNT_TOO_HIGH');
    expect((await read(saleId)).lines).toHaveLength(1);
  });

  it('removes the discount of a position with it', async () => {
    const saleId = await draftSale(15000);
    const lineId = (await addLine(saleId, accessory)).lines[1].id as string;
    await addLine(saleId, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 95,
      discount_target_line_id: lineId,
    });

    await call('delete', `/api/vehicle-sales/${saleId}/lines/${lineId}`).expect(
      200,
    );

    const sale = await read(saleId);
    expect(sale.lines.map((line) => line.line_type)).toEqual(['VEHICLE']);
    expect(Number(sale.sale_price)).toBe(15000);
  });

  it('refuses null as the description of a position', async () => {
    const saleId = await draftSale(15000);
    const lineId = (await addLine(saleId, accessory)).lines[1].id as string;

    await call('patch', `/api/vehicle-sales/${saleId}/lines/${lineId}`, {
      description: null,
    }).expect(400);
  });

  it.each([
    ['the confirmed positions as stored', 595, 201],
    ['a confirmed position with another amount', 600, 409],
  ])('invoices with %s', async (_case, confirmedTotal, status) => {
    const saleId = await draftSale(15000);
    const line = (await addLine(saleId, accessory)).lines[1];

    await call('post', `/api/vehicle-sales/${saleId}/finalize`, {
      confirmed: {
        sale_price: 15595,
        customer_id: suite.buyerId,
        trade_in: null,
        lines: [
          {
            id: line.id,
            description: accessory.description,
            quantity: 1,
            total_gross: confirmedTotal,
          },
        ],
      },
    }).expect(status);
  });

  it('stops the invoice when a position changed after the confirmation', async () => {
    const saleId = await draftSale(15000);
    await addLine(saleId, accessory);
    const refused = await call(
      'post',
      `/api/vehicle-sales/${saleId}/finalize`,
      {
        confirmed: {
          sale_price: 15595,
          customer_id: suite.buyerId,
          trade_in: null,
        },
      },
    ).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_DRAFT_CHANGED');
  });

  it('lets sales change and remove positions and nobody without the sale right', async () => {
    const saleId = await draftSale(15000);
    const added = await call(
      'post',
      `/api/vehicle-sales/${saleId}/lines`,
      accessory,
      bearers.SALES,
    ).expect(201);
    const lineId = (added.body.lines as Line[])[1].id as string;
    const url = `/api/vehicle-sales/${saleId}/lines`;
    for (const role of ['ACCOUNTING', 'TECH']) {
      await call('post', url, accessory, bearers[role]).expect(403);
      await call(
        'patch',
        `${url}/${lineId}`,
        { unit_price_gross: 1 },
        bearers[role],
      ).expect(403);
      await call('delete', `${url}/${lineId}`, undefined, bearers[role]).expect(
        403,
      );
    }
    const changed = await call(
      'patch',
      `${url}/${lineId}`,
      { unit_price_gross: 400, quantity: 2 },
      bearers.SALES,
    ).expect(200);
    expect(Number(changed.body.sale_price)).toBe(15800);
    const removed = await call(
      'delete',
      `${url}/${lineId}`,
      undefined,
      bearers.SALES,
    ).expect(200);
    expect(Number(removed.body.sale_price)).toBe(15000);
  });

  it('keeps a waived margin sale standard while it has further positions', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('LNWAIVE'),
      sellerType: 'CUSTOMER',
    });
    const created = await call('post', '/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 15000,
    }).expect(201);
    const saleId = created.body.id as string;
    await call('post', `/api/vehicle-sales/${saleId}/lines`, accessory).expect(
      409,
    );
    const waive = (waived: boolean) =>
      call('put', `/api/vehicle-sales/${saleId}/margin-waiver`, { waived });
    await waive(true).expect(200);
    await addLine(saleId, accessory);
    const refused = await waive(false).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_LINES_STANDARD_ONLY');
  });

  it('books car, accessory and transfer under their default revenue groups', async () => {
    const group = async (name: string) =>
      (
        await call('post', '/api/finance/revenue-groups', {
          name,
          tax_rate: 19,
          account_number: '8400',
        }).expect(201)
      ).body.id as number;
    const car = await group('Cars');
    const accessories = await group('Accessories');
    const transfer = await group('Transfer');
    // A configured group exports to its own account, so the accounting profile maps each one.
    const profile =
      await suite.prisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenantId },
      });
    await suite.prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as object[]),
          ...[car, accessories, transfer].map((id) => ({
            sourceCategoryKey: `revenue_group:${id}`,
            sourceCategoryLabel: `Group ${id}`,
            taxMode: 'STANDARD',
            taxRate: '19.00',
            revenueAccount: '8400',
            taxTreatment: 'automatic',
          })),
        ],
      },
    });
    await call('patch', '/api/finance/settings', {
      default_revenue_group_vehicle_standard_id: car,
      default_revenue_group_accessory_id: accessories,
      default_revenue_group_transfer_id: transfer,
    }).expect(200);

    const saleId = await draftSale(15000);
    await addLine(saleId, accessory);
    await addLine(saleId, {
      line_type: 'TRANSFER',
      description: 'Transfer',
      unit_price_gross: 119,
    });
    const { invoice } = await finalize(saleId);
    expect(invoice.items.map((item) => item.revenue_group_id)).toEqual([
      car,
      accessories,
      transfer,
    ]);
  });

  it('hides the positions of another tenant', async () => {
    const saleId = await draftSale(15000);
    await call(
      'post',
      `/api/vehicle-sales/${saleId}/lines`,
      accessory,
      `Bearer ${suite.otherAuthToken}`,
    ).expect(404);
  });

  const registrationFee = {
    line_type: 'REGISTRATION_FEE',
    description: 'Registration fee',
    unit_price_gross: 180,
  };
  const paidForBuyer = {
    ...registrationFee,
    tax_rule: 'PASS_THROUGH',
    pass_through_reference: 'B-17',
    pass_through_confirmed: true,
  };

  it('cases 20, 25 and 26: refuses pass-through money without receipt, with a discount or as its target', async () => {
    const saleId = await draftSale(15000);
    const url = `/api/vehicle-sales/${saleId}/lines`;
    for (const missing of [
      { pass_through_reference: ' ' },
      { pass_through_confirmed: false },
    ]) {
      const refused = await call('post', url, {
        ...paidForBuyer,
        unit_price_gross: 30,
        ...missing,
      }).expect(422);
      expect(refused.body.code).toBe('VEHICLE_SALE_PASS_THROUGH_UNCONFIRMED');
    }
    await call('post', url, {
      ...accessory,
      tax_rule: 'PASS_THROUGH',
      pass_through_reference: 'B-17',
      pass_through_confirmed: true,
    }).expect(422);

    const withFee = await addLine(saleId, paidForBuyer);
    // The confirmation is part of the position's audit entry.
    const audit = await suite.prisma.auditLog.findMany({
      where: {
        tenant_id: suite.tenantId,
        entity_type: 'VehicleSaleLine',
        entity_id: withFee.lines[1].id as string,
      },
    });
    expect(JSON.stringify(audit)).toContain('tax_confirmed_by');

    const target = await call('post', url, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 10,
      discount_target_line_id: withFee.lines[1].id,
    }).expect(422);
    expect(target.body.code).toBe('VEHICLE_SALE_DISCOUNT_ON_PASS_THROUGH');

    const fee = await addLine(saleId, registrationFee);
    const taxedId = fee.lines[2].id;
    await addLine(saleId, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 10,
      discount_target_line_id: taxedId,
    });
    const changed = await call('patch', `${url}/${taxedId}`, {
      tax_rule: 'PASS_THROUGH',
      pass_through_reference: 'B-18',
      pass_through_confirmed: true,
    }).expect(422);
    expect(changed.body.code).toBe('VEHICLE_SALE_DISCOUNT_ON_PASS_THROUGH');
  });

  it('AUT-4550: the revenue report, dashboard, weekly report and margin report leave the money out, also after its credit note', async () => {
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const reports = async () => {
      const revenue = await call(
        'get',
        `/api/finance/revenue-report?from=${day(-2)}&to=${day(2)}`,
      ).expect(200);
      const dashboard = await call(
        'get',
        '/api/finance/dashboard-revenue',
      ).expect(200);
      const margin = await call(
        'get',
        `/api/vehicle-stock/reports/margin?from=${day(-2)}&to=${day(2)}&limit=100`,
      ).expect(200);
      const owner = await suite.basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-user-${suite.tenantId}` },
      });
      // The weekly report is built from the signed-in user's context, not from a route.
      const weekly = await runWithTenantContext(
        suite.tenantId,
        async () =>
          suite.app.get(WeeklyReportDataService).load({
            siteId: owner.active_site_id as string,
            timeZone: 'Europe/Vienna',
            period: { from: day(-2), to: day(2), iso_week: '2026-W01' },
          }),
        {
          userId: owner.firebaseUid ?? '',
          role: 'OWNER',
          activeSiteId: owner.active_site_id,
        },
      );
      return {
        revenueNet: Number(revenue.body.totals.net),
        revenueGross: Number(revenue.body.totals.gross),
        dashboard: Number(dashboard.body.current.total),
        weekly: Number(weekly.revenue.totals.net),
        marginRevenue: Number(margin.body.totals.sale_price_total),
        margin: Number(margin.body.totals.gross_margin_total),
        sellers: margin.body.totals.by_seller.reduce(
          (total: number, row: { sale_price_total: string }) =>
            total + Number(row.sale_price_total),
          0,
        ) as number,
      };
    };

    const before = await reports();
    const saleId = await draftSale(11900);
    const sale = await addLine(saleId, paidForBuyer);
    expect(Number(sale.sale_price)).toBe(11900);
    expect(Number(sale.total_gross)).toBe(12080);

    const { invoice, totals } = await finalize(saleId);
    expect(invoice.total_gross.toFixed(2)).toBe('12080.00');
    expect(invoice.total_tax.toFixed(2)).toBe('1900.00');
    expect(invoice.non_revenue_total.toFixed(2)).toBe('180.00');
    expect(totals.total_gross).toBe('12080.00');
    expect(invoice.items.map((item) => item.non_revenue)).toEqual([
      null,
      'PASS_THROUGH',
    ]);

    const invoiced = await reports();
    expect(invoiced.revenueNet - before.revenueNet).toBeCloseTo(10000, 2);
    expect(invoiced.revenueGross - before.revenueGross).toBeCloseTo(11900, 2);
    expect(invoiced.dashboard - before.dashboard).toBeCloseTo(10000, 2);
    expect(invoiced.weekly - before.weekly).toBeCloseTo(10000, 2);
    expect(invoiced.marginRevenue - before.marginRevenue).toBeCloseTo(10000, 2);
    expect(invoiced.sellers - before.sellers).toBeCloseTo(10000, 2);
    // 11900 gross is 10000 net on a car that cost 12000 gross: the fee adds nothing to the margin.
    const car = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
    });
    expect(invoiced.margin - before.margin).toBeCloseTo(
      10000 - Number(car.cost_basis_snapshot),
      2,
    );

    const credit = await call(
      'post',
      `/api/invoices/${invoice.id}/credit-notes`,
      {
        date: invoice.date.toISOString().slice(0, 10),
        reason: 'Gebühr zurück',
        mode: 'PARTIAL',
        lines: [{ originalItemId: invoice.items[1].id, quantity: '1' }],
      },
    ).expect(201);
    expect(Number(credit.body.totalGross)).toBe(180);
    await call('post', `/api/credit-notes/${credit.body.id}/finalize`, {
      expectedVersion: credit.body.version as number,
      idempotencyKey: `pass-through-${saleId}`,
    }).expect((res) => {
      if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    });
    const note = await suite.prisma.creditNote.findFirstOrThrow({
      where: { id: credit.body.id as string, tenant_id: suite.tenantId },
    });
    expect(note.non_revenue_total.toFixed(2)).toBe('180.00');

    const credited = await reports();
    expect(credited).toEqual(invoiced);
  });
});
