import request from 'supertest';
import { VehicleInventoryRole } from '@prisma/client';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';
import {
  createSaleRoleBearers,
  saleRequests,
} from './helpers/vehicle-sale-requests.js';
import { readSaleReports } from './helpers/vehicle-sale-reports.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

// Fixture inputs, never compared with today: the tax day picks the 2026 tariff of the spec's
// acceptance cases, and the earlier payment only has to be shown back.
const fixtureTaxDate = '2026-06-15';
const fixturePaidDate = '2020-01-31';

/** AUT-4555: the NoVA line of a vehicle sale at an Austrian site (spec cases 8 and 14 to 19, 25). */
describe('Vehicle sale NoVA line (e2e)', () => {
  const suite = useVehicleStockSuite();
  const bearers: Record<string, string> = {};
  let sold = 0;

  beforeAll(async () => {
    const { basePrisma, prisma, tenantId } = suite;
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      countryIso: 'AT',
      taxRate: '20.00',
      includeVehicleMargin: true,
    });
    Object.assign(bearers, await createSaleRoleBearers(suite));
  });

  const call = saleRequests(suite);

  const ok = (status: number) => (res: request.Response) => {
    if (res.status !== status) throw new Error(JSON.stringify(res.body));
  };

  type NovaLine = {
    line_type: string;
    total_gross: string;
    id: string;
    nova: {
      state: 'OK' | 'CHECK';
      rate: number | null;
      co2: number | null;
      deduction: string | null;
      source_text: string | null;
    } | null;
  };
  type Sale = {
    vehicle_id: string;
    sale_price: string;
    total_gross: string;
    lines: NovaLine[];
  };

  /** A new car with 120 g/km WLTP, sold for 30,000.00. */
  async function newCarSale() {
    sold += 1;
    const { received } = await suite.createAndReceive({
      vin: vin(`NV${100 + sold}`),
      sellerType: 'VENDOR',
      price: 20000,
      extra: { tax_basis: 'VAT_SHOWN' },
    });
    await suite.prisma.vehicle.updateMany({
      where: { id: received.vehicle_id, tenant_id: suite.tenantId },
      data: {
        inventory_role: VehicleInventoryRole.NEW,
        co2_wltp_g_km: 120,
        fuel_type: 'PETROL',
      },
    });
    const created = await call('post', '/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 30000,
    }).expect(ok(201));
    return {
      saleId: created.body.id as string,
      vehicleId: received.vehicle_id as string,
    };
  }

  const read = async (saleId: string) =>
    (await call('get', `/api/vehicle-sales/${saleId}`).expect(200))
      .body as Sale;

  const novaLine = (sale: Sale) =>
    sale.lines.find((line) => line.line_type === 'NOVA')!;

  const fromCalculator = {
    source: 'CALCULATOR',
    net_price: 26000,
    tax_date: fixtureTaxDate,
  };

  /** Case 14: car, accessory 1,200.00 and fitting 240.00, NoVA from the calculator. */
  async function caseFourteen() {
    const sale = await newCarSale();
    const url = `/api/vehicle-sales/${sale.saleId}`;
    await call('post', `${url}/lines`, {
      line_type: 'ACCESSORY',
      description: 'Accessory',
      unit_price_gross: 1200,
    }).expect(ok(201));
    await call('post', `${url}/lines`, {
      line_type: 'FITTING',
      description: 'Fitting',
      unit_price_gross: 240,
    }).expect(ok(201));
    const proposal = await call('get', `${url}/nova-line`).expect(ok(200));
    expect(proposal.body).toMatchObject({
      net_price: '26000.00',
      co2_g_km: 120,
      paid: null,
    });
    await call('put', `${url}/nova-line`, fromCalculator).expect(ok(200));
    return sale;
  }

  const finalize = async (saleId: string) => {
    const res = await call(
      'post',
      `/api/vehicle-sales/${saleId}/finalize`,
    ).expect(ok(201));
    return suite.prisma.invoice.findFirstOrThrow({
      where: { id: res.body.invoice.id as string, tenant_id: suite.tenantId },
      include: { items: { orderBy: { position: 'asc' } } },
    });
  };

  const novaStatus = async (vehicleId: string) =>
    (
      await call('get', `/api/vehicle-stock/${vehicleId}/nova-status`).expect(
        200,
      )
    ).body as {
      status: string;
      entries: { status: string; amount: string | null; source: string }[];
    };

  async function fullCredit(invoice: { id: string; date: Date }) {
    const credit = await call(
      'post',
      `/api/invoices/${invoice.id}/credit-notes`,
      {
        date: invoice.date.toISOString().slice(0, 10),
        reason: 'Storno',
        mode: 'FULL',
      },
    ).expect(ok(201));
    const finalized = await call(
      'post',
      `/api/credit-notes/${credit.body.id}/finalize`,
      {
        expectedVersion: credit.body.version as number,
        idempotencyKey: `nova-${invoice.id}`,
      },
    ).expect(ok(201));
    return finalized.body as { id: string; version: number };
  }

  it('cases 14 and 16: invoices NoVA outside VAT and revenue and follows the car status', async () => {
    const before = await readSaleReports(suite);
    const { saleId, vehicleId } = await caseFourteen();
    const draft = await read(saleId);
    expect(Number(draft.sale_price)).toBe(31440);
    expect(Number(draft.total_gross)).toBe(32650);
    expect(novaLine(draft).nova).toMatchObject({
      state: 'OK',
      rate: 6,
      co2: 120,
      deduction: '350.00',
    });

    const invoice = await finalize(saleId);
    expect(invoice.total_gross.toFixed(2)).toBe('32650.00');
    expect(invoice.total_tax.toFixed(2)).toBe('5240.00');
    expect(invoice.non_revenue_total.toFixed(2)).toBe('1210.00');
    const item = invoice.items.at(-1)!;
    expect(item.non_revenue).toBe('NOVA');
    expect(item.nova_details).toMatchObject({
      source: 'CALCULATOR',
      rate: 6,
      co2: 120,
      deduction: '350.00',
    });
    expect(JSON.stringify(invoice.snapshot)).toContain('"nova_details"');
    const shown = await call('get', `/api/sales/invoices/${invoice.id}`).expect(
      200,
    );
    expect(shown.body.nova_total).toBe('1210.00');

    expect((await novaStatus(vehicleId)).entries[0]).toMatchObject({
      status: 'PAID',
      amount: '1210.00',
      source: 'OWN_SALE',
    });

    const invoiced = await readSaleReports(suite);
    expect(invoiced.revenueNet - before.revenueNet).toBeCloseTo(26200, 2);
    expect(invoiced.revenueGross - before.revenueGross).toBeCloseTo(31440, 2);
    expect(invoiced.dashboard - before.dashboard).toBeCloseTo(26200, 2);
    expect(invoiced.weekly - before.weekly).toBeCloseTo(26200, 2);
    expect(invoiced.marginRevenue - before.marginRevenue).toBeCloseTo(26200, 2);
    expect(invoiced.sellers - before.sellers).toBeCloseTo(26200, 2);

    const credit = await fullCredit(invoice);
    const credited = await readSaleReports(suite);
    expect(credited.revenueNet - before.revenueNet).toBeCloseTo(0, 2);
    expect(credited.dashboard - before.dashboard).toBeCloseTo(0, 2);
    expect(credited.weekly - before.weekly).toBeCloseTo(0, 2);
    expect((await novaStatus(vehicleId)).status).toBe('UNKNOWN');

    // Storno of the credit note: the NoVA is billed again, so the car counts as paid again.
    await call('post', `/api/credit-notes/${credit.id}/reversal`, {
      expectedVersion: credit.version,
    }).expect(ok(201));
    expect((await novaStatus(vehicleId)).status).toBe('PAID');
  });

  it('case 15: keeps the amount after a changed line and invoices only after the click', async () => {
    const { saleId } = await caseFourteen();
    const url = `/api/vehicle-sales/${saleId}`;
    const accessory = (await read(saleId)).lines.find(
      (line) => line.line_type === 'ACCESSORY',
    )!;
    await call('delete', `${url}/lines/${accessory.id}`).expect(ok(200));
    const changed = novaLine(await read(saleId));
    expect(Number(changed.total_gross)).toBe(1210);
    expect(changed.nova?.state).toBe('CHECK');
    const refused = await call('post', `${url}/finalize`).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_NOVA_CHECK');

    await call('put', `${url}/nova-line`, {
      ...fromCalculator,
      net_price: 25000,
    }).expect(ok(200));
    const updated = novaLine(await read(saleId));
    expect(Number(updated.total_gross)).toBe(1150);
    expect(updated.nova?.state).toBe('OK');
    await finalize(saleId);
  });

  it('marks a changed CO₂ value and handover day, and keeps the old amount once confirmed', async () => {
    const { saleId, vehicleId } = await caseFourteen();
    const url = `/api/vehicle-sales/${saleId}`;
    const setCo2 = (co2_wltp_g_km: number) =>
      suite.prisma.vehicle.updateMany({
        where: { id: vehicleId, tenant_id: suite.tenantId },
        data: { co2_wltp_g_km },
      });
    await setCo2(130);
    expect(novaLine(await read(saleId)).nova?.state).toBe('CHECK');
    await call('post', `${url}/nova-line/confirm`).expect(ok(201));
    expect(novaLine(await read(saleId)).nova?.state).toBe('OK');

    await suite.prisma.vehicleSale.updateMany({
      where: { id: saleId, tenant_id: suite.tenantId },
      data: { handed_over_at: new Date() },
    });
    const moved = novaLine(await read(saleId));
    expect(moved.nova?.state).toBe('CHECK');
    expect(Number(moved.total_gross)).toBe(1210);
  });

  it('takes a typed amount with its source, also 0.00, and needs both', async () => {
    const { saleId } = await newCarSale();
    const url = `/api/vehicle-sales/${saleId}/nova-line`;
    const missing = await call('put', url, {
      source: 'MANUAL',
      amount: 100,
      source_text: ' ',
    }).expect(422);
    expect(missing.body.code).toBe('VEHICLE_SALE_NOVA_INCOMPLETE');
    await call('put', url, {
      source: 'MANUAL',
      amount: 0,
      source_text: 'Electric car',
    }).expect(ok(200));
    const line = novaLine(await read(saleId));
    expect(Number(line.total_gross)).toBe(0);
    expect(line.nova).toMatchObject({
      source_text: 'Electric car',
      rate: null,
    });
    const invoice = await finalize(saleId);
    expect(invoice.items.at(-1)!.nova_details).toEqual({
      source: 'MANUAL',
      source_text: 'Electric car',
    });
  });

  it('asks for a reason on a car whose NoVA is already paid', async () => {
    const { saleId, vehicleId } = await newCarSale();
    await suite.prisma.vehicleNovaEntry.create({
      data: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleId,
        status: 'PAID',
        paid_on: new Date(`${fixturePaidDate}T00:00:00.000Z`),
        amount: 500,
        source: 'MANUAL',
      },
    });
    const url = `/api/vehicle-sales/${saleId}/nova-line`;
    const proposal = await call('get', url).expect(ok(200));
    expect(proposal.body.paid).toEqual({
      paid_on: fixturePaidDate,
      amount: '500.00',
    });
    const typed = { source: 'MANUAL', amount: 100, source_text: 'Tax office' };
    const refused = await call('put', url, typed).expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_NOVA_PAID_CONFIRM');
    await call('put', url, { ...typed, paid_reason: 'Second import' }).expect(
      ok(200),
    );
    await finalize(saleId);
  });

  it('cases 17 and 25: refuses the contract and a discount on NoVA', async () => {
    const { saleId } = await caseFourteen();
    const url = `/api/vehicle-sales/${saleId}`;
    const contract = await call('post', `${url}/kaufvertrag/pdf`).expect(422);
    expect(contract.body.code).toBe('KAUFVERTRAG_NOVA_LINE');
    const discount = await call('post', `${url}/lines`, {
      line_type: 'DISCOUNT',
      description: 'Discount',
      unit_price_gross: 10,
      discount_target_line_id: novaLine(await read(saleId)).id,
    }).expect(422);
    expect(discount.body.code).toBe('VEHICLE_SALE_DISCOUNT_ON_NOVA');
    await call('patch', `${url}/lines/${novaLine(await read(saleId)).id}`, {
      unit_price_gross: 1,
    }).expect(422);
  });

  it('refuses the NoVA tax rule on the normal line routes', async () => {
    const { saleId } = await newCarSale();
    const url = `/api/vehicle-sales/${saleId}`;
    await call('post', `${url}/lines`, {
      line_type: 'ACCESSORY',
      description: 'Accessory',
      unit_price_gross: 1200,
      tax_rule: 'NOVA',
    }).expect(400);
    await call('post', `${url}/lines`, {
      line_type: 'ACCESSORY',
      description: 'Accessory',
      unit_price_gross: 1200,
    }).expect(ok(201));
    const accessory = (await read(saleId)).lines.find(
      (line) => line.line_type === 'ACCESSORY',
    )!;
    await call('patch', `${url}/lines/${accessory.id}`, {
      tax_rule: 'NOVA',
    }).expect(400);
  });

  it('case 8: refuses NoVA on a margin sale', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('NVMARGIN'),
      sellerType: 'CUSTOMER',
    });
    const created = await call('post', '/api/vehicle-sales', {
      vehicle_id: received.vehicle_id,
      customer_id: suite.buyerId,
      sale_price: 14400,
    }).expect(ok(201));
    const refused = await call(
      'put',
      `/api/vehicle-sales/${created.body.id}/nova-line`,
      { source: 'MANUAL', amount: 100, source_text: 'x' },
    ).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_NOVA_STANDARD_ONLY');
  });

  it('case 19: refuses NoVA at a German site', async () => {
    const { saleId } = await newCarSale();
    const where = { id: suite.legalEntityId, tenant_id: suite.tenantId };
    await suite.prisma.legalEntity.updateMany({
      where,
      data: { country_iso: 'DE' },
    });
    try {
      await call('put', `/api/vehicle-sales/${saleId}/nova-line`, {
        source: 'MANUAL',
        amount: 100,
        source_text: 'x',
      }).expect(403);
    } finally {
      await suite.prisma.legalEntity.updateMany({
        where,
        data: { country_iso: 'AT' },
      });
    }
  });

  it('lets sales take over NoVA and nobody without the sale right', async () => {
    const { saleId } = await newCarSale();
    const url = `/api/vehicle-sales/${saleId}/nova-line`;
    const typed = { source: 'MANUAL', amount: 100, source_text: 'Tax office' };
    for (const role of ['ACCOUNTING', 'TECH']) {
      await call('get', url, undefined, bearers[role]).expect(403);
      await call('put', url, typed, bearers[role]).expect(403);
      await call('post', `${url}/confirm`, undefined, bearers[role]).expect(
        403,
      );
    }
    await call('put', url, typed, bearers.SALES).expect(ok(200));
    await call('put', url, typed, `Bearer ${suite.otherAuthToken}`).expect(404);
  });
});
