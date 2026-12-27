import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownVehicleSaleSuite } from './helpers/vehicle-sale-teardown.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';

const TRADE_IN_VIN = 'TRDNB000000000001';

function soldVin(tag: string) {
  return `WVWSALE${tag.padStart(10, '0').slice(-10)}`;
}

describe('Vehicle sale trade-in (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let otherAuthToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let vendorId: string;
  let buyerId: string;
  let otherBuyerId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    installFakeInvoiceArchiveStorage(app);

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'vehicle-trade-in');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    const otherTenant = await createTestTenant(
      basePrisma,
      'vehicle-trade-in-b',
    );
    otherTenantId = otherTenant.tenantId;
    otherAuthToken = createTestAuthToken(app.get(AuthService), otherTenant);

    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Demo Vehicle Vendor',
        email: 'vendor-trade-in@test.invalid',
        account_number: 'VC-TRADE-IN',
      },
    });
    vendorId = vendor.id;

    const buyer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: 'Buyer',
        email: 'buyer-trade-in@test.invalid',
        type: 'PRIVATE',
        address_street: 'Musterweg 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    buyerId = buyer.id;

    const otherBuyer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Other',
        last_name: 'Buyer',
        email: 'other-buyer-trade-in@test.invalid',
        type: 'PRIVATE',
        address_street: 'Musterweg 2',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    otherBuyerId = otherBuyer.id;

    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      includeVehicleMargin: true,
    });
  });

  afterAll(() =>
    teardownVehicleSaleSuite(app, basePrisma, tenantId, otherTenantId),
  );

  async function receiveStockVehicle(
    vin: string,
    price: number,
    purchase: Record<string, unknown> = {},
  ) {
    const created = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: price,
        ...purchase,
      })
      .expect(201);
    const received = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${created.body.id}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    return received.body.vehicle_id as string;
  }

  async function createDraftSale(
    vehicleId: string,
    salePrice: number,
    customerId = buyerId,
  ) {
    const res = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: vehicleId,
        customer_id: customerId,
        sale_price: salePrice,
      })
      .expect(201);
    return res.body.id as string;
  }

  function putTradeIn(saleId: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vin: TRADE_IN_VIN,
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
        first_registration_date: '2016-03-01',
        ...body,
      });
  }

  it('AUT-3583: bills the full price and books the trade-in as part payment', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0001'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);

    const set = await putTradeIn(saleId, { allowance: 15000 }).expect(200);
    expect(set.body.trade_in_purchase).toMatchObject({
      vin: TRADE_IN_VIN,
      status: 'DRAFT',
      acquisition_kind: 'TRADE_IN',
      seller_type: 'CUSTOMER',
      customer_id: buyerId,
      year: 2016,
      mileage: 98000,
    });
    expect(Number(set.body.amount_due_preview)).toBe(5000);

    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const invoiceId = finalized.body.invoice.id as string;

    // Full price on the invoice, net + VAT = gross; margin VAT on 20000 - 10000 cost.
    expect(Number(finalized.body.invoice.total_gross)).toBe(20000);
    expect(Number(finalized.body.invoice.total_tax)).toBeCloseTo(1666.67, 2);
    expect(Number(finalized.body.invoice.total_net)).toBeCloseTo(18333.33, 2);
    expect(finalized.body.invoice.status).toBe('FINALIZED');

    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: invoiceId },
    });
    expect(items).toHaveLength(1);
    expect(items[0].line_total?.toFixed(2)).toBe('20000.00');
    // AUT-2595: without a configured default group the line carries no fixed English group name.
    expect(items[0].revenue_group_name).toBeNull();

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { snapshot: true, tax_mode: true },
    });
    expect(invoice.tax_mode).toBe('MARGIN_SCHEME');
    expect(invoice.snapshot).toMatchObject({
      total_gross: '20000.00',
      in_kind_offset: {
        description: `Skoda Octavia, Baujahr 2016, FIN ${TRADE_IN_VIN}`,
        amount: '15000.00',
      },
    });

    // Only the rest is open; the trade-in is listed as a settled, non-money row.
    const settlement = await request(app.getHttpServer())
      .get(`/api/invoices/${invoiceId}/settlement`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(settlement.body.outstanding).toBe('5000.00');
    expect(settlement.body.bankPayments).toEqual([
      expect.objectContaining({
        method: 'TRADE_IN_OFFSET',
        amount: '15000.00',
        manual: false,
      }),
    ]);

    // Revenue report and margin report show the same net turnover, the full price less margin VAT.
    const { date } = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date: true },
    });
    const day = date.toISOString().slice(0, 10);
    const report = async (path: string) =>
      (
        await request(app.getHttpServer())
          .get(path)
          .query({ from: day, to: day })
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200)
      ).body;
    const revenue = await report('/api/finance/revenue-report');
    const margin = await report('/api/vehicle-stock/reports/margin');
    expect(revenue.totals.net).toBe('18333.33');
    expect(margin.totals.sale_price_total).toBe('18333.33');

    const audits = await prisma.auditLog.findMany({
      where: { entity_type: 'VehicleSale', entity_id: saleId },
    });
    const nettingAudit = audits.find(
      (row) =>
        (row.after as { invoice_id?: string } | null)?.invoice_id === invoiceId,
    );
    expect(nettingAudit).toBeDefined();
    expect(nettingAudit?.after).toMatchObject({
      trade_in_allowance: '15000.00',
      amount_due: '5000.00',
      invoice_number: finalized.body.invoice.invoice_number,
    });
    expect(
      audits.some(
        (row) =>
          (row.after as { trade_in_purchase_id?: string } | null)
            ?.trade_in_purchase_id === set.body.trade_in_purchase.id,
      ),
    ).toBe(true);
  });

  async function swapAndSellBoth(tag: string, actualValue: number | undefined) {
    const vehicleId = await receiveStockVehicle(soldVin(tag), 15000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, {
      allowance: 5000,
      actual_value: actualValue,
      vin: `TRDAUT4240${tag.padStart(7, '0')}`,
    }).expect(200);
    const sale = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const received = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${set.body.trade_in_purchase.id}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const tradeInVehicleId = received.body.vehicle_id as string;
    const tradeInCar = await prisma.vehicle.findFirstOrThrow({
      where: { id: tradeInVehicleId },
      select: { stock_cost_basis: true },
    });
    const resaleId = await createDraftSale(tradeInVehicleId, 6000);
    const resaleDraft = await request(app.getHttpServer())
      .get(`/api/vehicle-sales/${resaleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const resale = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${resaleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    const offset = await prisma.payment.findFirstOrThrow({
      where: { invoice_id: sale.body.invoice.id },
      select: { amount: true },
    });
    return {
      set: set.body,
      stockCost: tradeInCar.stock_cost_basis?.toFixed(2),
      invoice: sale.body.invoice,
      offset: offset.amount.toFixed(2),
      resaleDraft: resaleDraft.body,
      resaleInvoice: resale.body.invoice,
    };
  }

  it('AUT-4240: AT taxes the swap at the actual value of the trade-in', async () => {
    const result = await swapAndSellBoth('4001', 4000);

    expect(result.set.trade_in_actual_value_applies).toBe(true);
    // (19000 - 15000) / 6, while the buyer is billed and credited as agreed.
    expect(Number(result.set.margin_vat_preview)).toBeCloseTo(666.67, 2);
    expect(Number(result.set.amount_due_preview)).toBe(15000);
    expect(Number(result.invoice.total_gross)).toBe(20000);
    expect(Number(result.invoice.total_tax)).toBeCloseTo(666.67, 2);
    expect(result.offset).toBe('5000.00');
    expect(result.stockCost).toBe('5000.00');
    // The trade-in costs 5000, of which 4000 is the purchase price for the margin VAT.
    expect(Number(result.resaleDraft.purchase_price_preview)).toBe(4000);
    expect(Number(result.resaleDraft.cost_basis_preview)).toBe(5000);
    expect(Number(result.resaleInvoice.total_tax)).toBeCloseTo(333.33, 2);
  });

  it('AUT-4240: AT keeps the agreed amount when the actual value equals it', async () => {
    const result = await swapAndSellBoth('4002', 5000);

    expect(result.set.trade_in_purchase.trade_in_actual_value).toBeNull();
    expect(Number(result.invoice.total_tax)).toBeCloseTo(833.33, 2);
    expect(Number(result.resaleDraft.purchase_price_preview)).toBe(5000);
    expect(Number(result.resaleInvoice.total_tax)).toBeCloseTo(166.67, 2);
  });

  it('AUT-4240: DE ignores an actual value and uses the agreed amount', async () => {
    const setCountry = (country_iso: 'AT' | 'DE') =>
      prisma.legalEntity.updateMany({
        where: { tenant_id: tenantId },
        data: { country_iso },
      });
    await setCountry('DE');
    try {
      const result = await swapAndSellBoth('4003', 4000);

      expect(result.set.trade_in_actual_value_applies).toBe(false);
      expect(result.set.trade_in_purchase.trade_in_actual_value).toBeNull();
      // 19 % contained in 20000 - 15000, and in 6000 - 5000.
      expect(Number(result.invoice.total_tax)).toBeCloseTo(798.32, 2);
      expect(Number(result.resaleDraft.purchase_price_preview)).toBe(5000);
      expect(Number(result.resaleInvoice.total_tax)).toBeCloseTo(159.66, 2);
    } finally {
      await setCountry('AT');
    }
  });

  it('AUT-4240: a waiver after the trade-in was received books its excess back to the purchase price', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('4005'), 15000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, {
      allowance: 5000,
      actual_value: 4000,
      vin: 'TRDAUT42400004005',
    }).expect(200);
    const purchaseId = set.body.trade_in_purchase.id as string;
    const received = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${purchaseId}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    await request(app.getHttpServer())
      .put(`/api/vehicle-sales/${saleId}/margin-waiver`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ waived: true })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const purchase = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: purchaseId },
      include: { vehicle: true, ledger_entries: true },
    });
    const sum = (type: string) =>
      purchase.ledger_entries
        .filter((row) => row.entry_type === type)
        .reduce((total, row) => total + Number(row.amount), 0);
    expect(purchase.trade_in_actual_value).toBeNull();
    expect(sum('PURCHASE')).toBeCloseTo(5000, 2);
    expect(sum('ADJUSTMENT')).toBeCloseTo(0, 2);
    expect(purchase.vehicle!.stock_cost_basis?.toFixed(2)).toBe('5000.00');

    const resaleId = await createDraftSale(
      received.body.vehicle_id as string,
      6000,
    );
    const resale = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${resaleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    // (6000 - 5000) / 6.
    expect(Number(resale.body.invoice.total_tax)).toBeCloseTo(166.67, 2);
  });

  it('AUT-4240: rejects an actual value above the allowance with its error code', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('4004'), 15000);
    const saleId = await createDraftSale(vehicleId, 20000);

    const res = await putTradeIn(saleId, {
      allowance: 5000,
      actual_value: 5001,
      vin: 'TRDAUT42400004004',
    }).expect(422);
    expect(res.body.code).toBe('VEHICLE_TRADE_IN_ACTUAL_VALUE_INVALID');
  });

  it('AUT-3583: marks the invoice paid when the trade-in covers the whole price', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0011'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    await putTradeIn(saleId, {
      allowance: 20000,
      vin: 'TRDNB000000003583',
    }).expect(200);

    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    expect(Number(finalized.body.invoice.total_gross)).toBe(20000);
    expect(finalized.body.invoice.status).toBe('PAID');
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id },
      select: { status: true },
    });
    expect(stored.status).toBe('PAID');
    const offset = await prisma.payment.findFirstOrThrow({
      where: { invoice_id: finalized.body.invoice.id },
      select: { bank_reopen_status: true },
    });
    expect(offset.bank_reopen_status).toBe('FINALIZED');
  });

  it.each([
    ['new car', 'NEW', 'VAT_SHOWN', false],
    ['demo car', 'DEMO', 'VAT_SHOWN', false],
    ['used car with VAT shown', 'USED', 'VAT_SHOWN', false],
    ['waived margin sale', 'USED', 'DEALER_MARGIN', true],
  ])(
    'AUT-4507: %s shows full price and VAT, and the trade-in only lowers the open amount',
    async (label, role, taxBasis, waive) => {
      // VINs have no I, O or Q.
      const tag = `45${role}${waive ? 'W' : ''}`.replace(/[IOQ]/g, 'X');
      const vehicleId = await receiveStockVehicle(soldVin(tag), 20000, {
        inventory_role: role,
        tax_basis: taxBasis,
      });
      const saleId = await createDraftSale(vehicleId, 30000);
      if (waive) {
        await request(app.getHttpServer())
          .put(`/api/vehicle-sales/${saleId}/margin-waiver`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ waived: true })
          .expect(200);
      }
      const tradeInVin = `TRDAUT4507${tag.padStart(7, '0')}`;
      const set = await putTradeIn(saleId, {
        allowance: 8000,
        vin: tradeInVin,
      }).expect(200);

      const finalized = await request(app.getHttpServer())
        .post(`/api/vehicle-sales/${saleId}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(201);

      const { invoice } = finalized.body;
      expect(invoice.tax_mode).toBe('STANDARD');
      expect(Number(invoice.total_gross)).toBe(30000);
      expect(Number(invoice.total_net)).toBeCloseTo(25000, 2);
      expect(Number(invoice.total_tax)).toBeCloseTo(5000, 2);
      const settlement = await request(app.getHttpServer())
        .get(`/api/invoices/${invoice.id}/settlement`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(settlement.body.outstanding).toBe('22000.00');

      // The private buyer's car enters stock under the margin scheme.
      const received = await request(app.getHttpServer())
        .post(`/api/vehicle-purchases/${set.body.trade_in_purchase.id}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(201);
      expect(received.body.tax_basis).toBe('PRIVATE_SELLER');
      expect(
        await prisma.vehicle.findFirstOrThrow({
          where: { id: received.body.vehicle_id },
        }),
      ).toMatchObject({ stock_status: 'IN_STOCK', tax_scheme: 'MARGIN' });
    },
  );

  it('AUT-4507: a business seller has to choose the tax type before the trade-in enters stock', async () => {
    const business = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        company_name: 'Demo Fleet GmbH',
        first_name: 'Fleet',
        last_name: 'Contact',
        email: 'fleet-4507@test.invalid',
        type: 'COMPANY',
      },
    });
    const vehicleId = await receiveStockVehicle(soldVin('4507B'), 20000, {
      tax_basis: 'VAT_SHOWN',
    });
    const saleId = await createDraftSale(vehicleId, 30000, business.id);
    const set = await putTradeIn(saleId, {
      allowance: 8000,
      vin: 'TRDAUT4507B000001',
    }).expect(200);
    const purchaseUrl = `/api/vehicle-purchases/${set.body.trade_in_purchase.id}`;

    const refused = await request(app.getHttpServer())
      .post(`${purchaseUrl}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_TAX_BASIS_MISSING');

    await request(app.getHttpServer())
      .post(`${purchaseUrl}/tax-basis`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ tax_basis: 'VAT_SHOWN' })
      .expect(201);
    const received = await request(app.getHttpServer())
      .post(`${purchaseUrl}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    expect(
      await prisma.vehicle.findFirstOrThrow({
        where: { id: received.body.vehicle_id },
      }),
    ).toMatchObject({ tax_scheme: 'STANDARD' });
  });

  it('rejects a zero, negative, over-price or malformed trade-in', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0002'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);

    await putTradeIn(saleId, { allowance: 0 }).expect(400);
    await putTradeIn(saleId, { allowance: -100 }).expect(400);
    await putTradeIn(saleId, { allowance: 15000.001 }).expect(400);
    await putTradeIn(saleId, { vin: 'SHORT' }).expect(400);
    await putTradeIn(saleId, { vin: 'TRDNB00000000000I' }).expect(400);

    const overPrice = await putTradeIn(saleId, { allowance: 25000 }).expect(
      422,
    );
    expect(overPrice.body.code).toBe('TRADE_IN_ALLOWANCE_INVALID');

    const sameCar = await putTradeIn(saleId, {
      allowance: 1000,
      vin: soldVin('0002'),
    }).expect(422);
    expect(sameCar.body.code).toBe('TRADE_IN_VIN_IS_SOLD_VEHICLE');

    const sale = await request(app.getHttpServer())
      .get(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(sale.body.trade_in_purchase).toBeNull();
  });

  it('keeps the trade-in purchase owned by its sale: no cancel, edit, or delete outside it', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0003'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, { allowance: 15000 }).expect(200);
    const tradeInId = set.body.trade_in_purchase.id as string;

    await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${tradeInId}/cancel`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);
    await request(app.getHttpServer())
      .patch(`/api/vehicle-purchases/${tradeInId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ purchase_price: 1 })
      .expect(409);
    await request(app.getHttpServer())
      .delete(`/api/vehicle-purchases/${tradeInId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    const stock = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: TRADE_IN_VIN })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      stock.body.data.some(
        (row: { draft_purchase_id?: string }) =>
          row.draft_purchase_id === tradeInId,
      ),
    ).toBe(false);
  });

  it('removes a draft trade-in from the sale and deletes its draft purchase', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0004'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, { allowance: 15000 }).expect(200);
    const tradeInId = set.body.trade_in_purchase.id as string;

    const removed = await request(app.getHttpServer())
      .delete(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(removed.body.trade_in_purchase).toBeNull();
    expect(removed.body.amount_due_preview).toBe('20000');

    await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/${tradeInId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
  });

  it('refuses a buyer change and a sale price below the allowance while a trade-in is attached', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0005'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    await putTradeIn(saleId, { allowance: 15000 }).expect(200);

    await request(app.getHttpServer())
      .patch(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ customer_id: otherBuyerId })
      .expect(422);

    const lowered = await request(app.getHttpServer())
      .patch(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ sale_price: 10000 })
      .expect(422);
    expect(lowered.body.code).toBe('TRADE_IN_ALLOWANCE_INVALID');
  });

  it('AUT-3583: a full credit note on a trade-in invoice takes back the full price', async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0006'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    await putTradeIn(saleId, { allowance: 15000 }).expect(200);
    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const committed = await prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id },
      select: { date: true },
    });
    const credit = await request(app.getHttpServer())
      .post(`/api/invoices/${finalized.body.invoice.id}/credit-notes`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        date: committed.date.toISOString().slice(0, 10),
        reason: 'Customer return',
        mode: 'FULL',
      })
      .expect(201);
    // The sale is undone at its price; the trade-in part payment stays booked (the car was received).
    expect(credit.body.totalGross).toBe('20000.00');
    expect(credit.body.items).toHaveLength(1);
    expect(Number(credit.body.items[0].snapshot.gross)).toBe(20000);
  });

  it("hides another tenant's sale from the trade-in endpoints", async () => {
    const vehicleId = await receiveStockVehicle(soldVin('0007'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);

    await request(app.getHttpServer())
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .send({
        allowance: 1000,
        vin: TRADE_IN_VIN,
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
      })
      .expect(404);
  });

  it('AUT-3577: asks before taking a trade-in car that another customer owns', async () => {
    const knownVin = 'TRDNFRE1GN0000001';
    await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: otherBuyerId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        vin: knownVin,
        mileage: 120000,
        inventory_role: 'CUSTOMER',
      },
    });
    const vehicleId = await receiveStockVehicle(soldVin('0008'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);

    const refused = await putTradeIn(saleId, {
      allowance: 1000,
      vin: knownVin,
    }).expect(409);
    expect(refused.body).toMatchObject({
      code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
      currentOwner: 'Other Buyer',
      sellerName: 'Demo Buyer',
      currentMileage: '120000',
      newMileage: '98000',
    });
    expect(
      await prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } }),
    ).toMatchObject({ trade_in_purchase_id: null });

    await putTradeIn(saleId, {
      allowance: 1000,
      vin: knownVin,
      confirm_stock_data_overwrite: true,
    }).expect(200);
  });

  it('AUT-3577: rejects a trade-in VIN that is in dealer stock, even with the confirmation', async () => {
    const stockVin = soldVin('0009');
    await receiveStockVehicle(stockVin, 9000);
    const vehicleId = await receiveStockVehicle(soldVin('0010'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);

    const refused = await putTradeIn(saleId, {
      allowance: 1000,
      vin: stockVin,
      confirm_stock_data_overwrite: true,
    }).expect(409);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_VIN_IN_STOCK');
    expect(
      await prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } }),
    ).toMatchObject({ trade_in_purchase_id: null });
  });

  async function finalizeSale(saleId: string) {
    await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
  }

  async function receiveTradeIn(purchaseId: string) {
    const received = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${purchaseId}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    return received.body.vehicle_id as string;
  }

  function listPurchaseDrafts(vin: string, token = authToken) {
    return request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ stock_status: 'PURCHASE_DRAFT', search: vin })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  }

  it('AUT-3586: an invoiced trade-in is listed as open until it is booked in', async () => {
    const vin = 'TRDAUT35860000001';
    const vehicleId = await receiveStockVehicle(soldVin('3586A'), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, { allowance: 5000, vin }).expect(200);
    const purchaseId = set.body.trade_in_purchase.id as string;

    // Before the invoice it is still the customer's car.
    expect((await listPurchaseDrafts(vin)).body.data).toEqual([]);

    await finalizeSale(saleId);
    const open = await listPurchaseDrafts(vin);
    expect(open.body.data).toEqual([
      expect.objectContaining({
        draft_purchase_id: purchaseId,
        trade_in_pending: true,
      }),
    ]);
    expect(open.body.meta.total).toBe(1);
    expect((await listPurchaseDrafts(vin, otherAuthToken)).body.data).toEqual(
      [],
    );

    await receiveTradeIn(purchaseId);
    expect((await listPurchaseDrafts(vin)).body.data).toEqual([]);
  });

  async function saleWithBookedInTradeIn(tag: string, vin: string) {
    const vehicleId = await receiveStockVehicle(soldVin(tag), 10000);
    const saleId = await createDraftSale(vehicleId, 20000);
    const set = await putTradeIn(saleId, { allowance: 5000, vin }).expect(200);
    const purchaseId = set.body.trade_in_purchase.id as string;
    return {
      saleId,
      purchaseId,
      tradeInVehicleId: await receiveTradeIn(purchaseId),
    };
  }

  async function expectIntakeUndone(purchaseId: string, vehicleId: string) {
    const purchase = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: purchaseId },
      include: { ledger_entries: true },
    });
    expect(purchase.status).toBe('CANCELLED');
    expect(
      purchase.ledger_entries.reduce(
        (total, row) => total + Number(row.amount),
        0,
      ),
    ).toBeCloseTo(0, 2);
    const car = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId },
    });
    expect(car.stock_status).toBeNull();
    expect(car.customer_id).toBe(buyerId);
  }

  it('AUT-3586: removing a trade-in booked in before the invoice takes it out of stock again', async () => {
    const sold = await saleWithBookedInTradeIn('3586B', 'TRDAUT35860000002');

    const removed = await request(app.getHttpServer())
      .delete(`/api/vehicle-sales/${sold.saleId}/trade-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(removed.body.trade_in_purchase).toBeNull();
    await expectIntakeUndone(sold.purchaseId, sold.tradeInVehicleId);
  });

  it('AUT-3586: cancelling the sale undoes a trade-in booked in before the invoice', async () => {
    const sold = await saleWithBookedInTradeIn('3586C', 'TRDAUT35860000003');

    await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${sold.saleId}/cancel`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ reason: 'Customer backs out' })
      .expect(201);

    await expectIntakeUndone(sold.purchaseId, sold.tradeInVehicleId);
  });

  it('AUT-3586: keeps the trade-in on the sale when its car was reserved meanwhile', async () => {
    const sold = await saleWithBookedInTradeIn('3586D', 'TRDAUT35860000004');
    await prisma.vehicle.update({
      where: { id: sold.tradeInVehicleId },
      data: {
        stock_status: 'RESERVED',
        reserved_for_customer_id: otherBuyerId,
      },
    });

    const refused = await request(app.getHttpServer())
      .delete(`/api/vehicle-sales/${sold.saleId}/trade-in`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    expect(refused.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_RESERVED');
    expect(
      await prisma.vehicleSale.findFirstOrThrow({ where: { id: sold.saleId } }),
    ).toMatchObject({ trade_in_purchase_id: sold.purchaseId });
  });
});
