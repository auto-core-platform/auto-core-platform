import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  bookPaintCost,
  useVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3579: the tax type of the purchase decides how the car is invoiced, per case of the ticket. */
describe('Vehicle sale tax type from the purchase (e2e)', () => {
  const suite = useVehicleStockSuite();

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;
  const get = async (url: string) =>
    (await request(http()).get(url).set('Authorization', auth()).expect(200))
      .body;
  const post = (url: string, body: object = {}) =>
    request(http()).post(url).set('Authorization', auth()).send(body);

  const draftPurchase = async (tag: string, extra: object) =>
    (
      await post('/api/vehicle-purchases', {
        seller_type: 'VENDOR',
        vendor_id: suite.vendorId,
        vin: vin(tag),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2024,
        purchase_price: 12000,
        ...extra,
      }).expect(201)
    ).body.id as string;

  async function stock(tag: string, extra: object) {
    const id = await draftPurchase(tag, extra);
    const received = await post(`/api/vehicle-purchases/${id}/receive`).expect(
      201,
    );
    const vehicleId = received.body.vehicle_id as string;
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
    });
    return { purchaseId: id, vehicleId, vehicle };
  }

  const draftSale = async (vehicleId: string, salePrice = 18000) =>
    (
      await post('/api/vehicle-sales', {
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: salePrice,
      }).expect(201)
    ).body.id as string;

  const finalize = (saleId: string) =>
    post(`/api/vehicle-sales/${saleId}/finalize`);

  const waive = (saleId: string, waived: boolean) =>
    request(http())
      .put(`/api/vehicle-sales/${saleId}/margin-waiver`)
      .set('Authorization', auth())
      .send({ waived });

  const privateSeller = () => ({
    seller_type: 'CUSTOMER',
    vendor_id: undefined,
    customer_id: suite.sellerCustomerId,
  });

  it.each([
    ['private seller', 'PRIV', () => privateSeller(), 'MARGIN'],
    ['shown VAT', 'VATS', () => ({ tax_basis: 'VAT_SHOWN' }), 'STANDARD'],
    ['dealer margin', 'DLRM', () => ({ tax_basis: 'DEALER_MARGIN' }), 'MARGIN'],
    [
      'exempt seller',
      'EXMP',
      () => ({
        tax_basis: 'EXEMPT_NO_VAT',
        seller_invoice_number: 'ARZT-7',
      }),
      'MARGIN',
    ],
    [
      'tax-free EU delivery',
      'EUTF',
      () => ({ tax_basis: 'EU_TAX_FREE', seller_invoice_number: 'IT-2041' }),
      'STANDARD',
    ],
    [
      'new car',
      'NEWC',
      () => ({ tax_basis: 'DEALER_MARGIN', inventory_role: 'NEW' }),
      'STANDARD',
    ],
    [
      'demo car',
      'DEMC',
      () => ({ ...privateSeller(), inventory_role: 'DEMO' }),
      'STANDARD',
    ],
  ])('%s: invoices as %s', async (_name, tag, extra, scheme) => {
    const { vehicle, vehicleId } = await stock(tag, extra());
    expect(vehicle.tax_scheme).toBe(scheme);
    const saleId = await draftSale(vehicleId);
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    expect(preview.tax_scheme_preview).toBe(scheme);
    const { invoice } = (await finalize(saleId).expect(201)).body;
    expect(Number(invoice.total_gross)).toBe(18000);
    if (scheme === 'STANDARD') {
      expect(invoice.tax_mode).toBe('STANDARD');
      expect(Number(invoice.total_net)).toBe(15000);
      expect(Number(invoice.total_tax)).toBe(3000);
      expect(Number(preview.net_price_preview)).toBe(15000);
      expect(Number(preview.vat_preview)).toBe(3000);
    } else {
      expect(invoice.tax_mode).toBe('MARGIN_SCHEME');
      expect(Number(invoice.total_tax)).toBe(1000);
      expect(preview.net_price_preview).toBeNull();
    }
  });

  it('refuses to receive a business purchase without its tax type and keeps the draft', async () => {
    const id = await draftPurchase('NOBASIS', {});
    const refused = await post(`/api/vehicle-purchases/${id}/receive`).expect(
      422,
    );
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_TAX_BASIS_MISSING');
    expect((await get(`/api/vehicle-purchases/${id}`)).status).toBe('DRAFT');
  });

  it('asks for the seller invoice of an EU delivery and never lets it be margin-taxed', async () => {
    const id = await draftPurchase('EUNOINV', { tax_basis: 'EU_TAX_FREE' });
    const refused = await post(`/api/vehicle-purchases/${id}/receive`).expect(
      422,
    );
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_SELLER_INVOICE_MISSING');
    await post(`/api/vehicle-purchases/${id}/tax-basis`, {
      tax_basis: 'EU_TAX_FREE',
      seller_invoice_number: 'IT-1',
    }).expect(201);
    const received = await post(`/api/vehicle-purchases/${id}/receive`).expect(
      201,
    );
    // The stored answer is final: the EU purchase cannot be relabelled as a margin purchase.
    await post(`/api/vehicle-purchases/${id}/tax-basis`, {
      tax_basis: 'DEALER_MARGIN',
    }).expect(409);
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: received.body.vehicle_id, tenant_id: suite.tenantId },
    });
    expect(vehicle.tax_scheme).toBe('STANDARD');
  });

  it('deducts shown input VAT from purchase cost: profit is net sale minus net purchase and costs', async () => {
    const { vehicleId } = await stock('PROFIT', { tax_basis: 'VAT_SHOWN' });
    await bookPaintCost(suite, vehicleId);
    const saleId = await draftSale(vehicleId);
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    // 12,000 gross purchase = 10,000 net, plus 2,400 net costs; 18,000 gross sale = 15,000 net.
    expect(Number(preview.cost_basis_preview)).toBe(12400);
    expect(Number(preview.gross_profit_preview)).toBe(2600);
    await finalize(saleId).expect(201);
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
    });
    expect(sale.cost_basis_snapshot?.toFixed(2)).toBe('12400.00');
    expect(sale.input_vat_snapshot?.toFixed(2)).toBe('2000.00');
    expect(sale.margin_vat_snapshot).toBeNull();
    // A window around the sale, derived from the clock that dates the invoice.
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const report = await get(
      `/api/vehicle-stock/reports/margin?from=${day(-2)}&to=${day(2)}&limit=100`,
    );
    const row = report.data.find(
      (entry: { id: string }) => entry.id === saleId,
    );
    expect(row.gross_margin_eur).toBe('2600.00');
    expect(row.margin_taxed).toBe(false);
    // Margin-scheme and standard-VAT sales are totalled apart.
    const { by_tax_scheme: split } = report.totals;
    expect(split.STANDARD.count + split.MARGIN.count).toBe(report.totals.count);
    expect(split.STANDARD.count).toBeGreaterThan(0);
    expect(split.MARGIN.count).toBeGreaterThan(0);
  });

  it('waives the margin scheme for one sale, taxes the whole price and records it', async () => {
    const { vehicleId } = await stock('WAIVE', privateSeller());
    const saleId = await draftSale(vehicleId);
    const waived = await waive(saleId, true).expect(200);
    expect(waived.body.tax_scheme_preview).toBe('STANDARD');
    expect(Number(waived.body.vat_preview)).toBe(3000);
    const audit = await suite.prisma.auditLog.findFirst({
      where: {
        tenant_id: suite.tenantId,
        entity_id: saleId,
        entity_type: 'VehicleSale',
      },
    });
    expect(audit).not.toBeNull();
    const { invoice } = (await finalize(saleId).expect(201)).body;
    expect(invoice.tax_mode).toBe('STANDARD');
    expect(Number(invoice.total_tax)).toBe(3000);
    // A private purchase gives no input VAT, waived or not.
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
    });
    expect(sale.input_vat_snapshot?.toFixed(2)).toBe('0.00');
    expect(sale.cost_basis_snapshot?.toFixed(2)).toBe('12000.00');
  });

  it('offers no waiver on standard-VAT stock', async () => {
    const { vehicleId } = await stock('NOWAIVE', { tax_basis: 'VAT_SHOWN' });
    const saleId = await draftSale(vehicleId);
    const refused = await waive(saleId, true).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_MARGIN_WAIVER_NOT_APPLICABLE');
  });

  it('sells old stock from a business only after its tax type is confirmed', async () => {
    const { purchaseId, vehicleId } = await stock('LEGACY', {
      tax_basis: 'DEALER_MARGIN',
    });
    // Stock received before the question existed has no answer and is margin stock.
    await suite.prisma.vehiclePurchase.updateMany({
      where: { id: purchaseId, tenant_id: suite.tenantId },
      data: { tax_basis: null },
    });
    const saleId = await draftSale(vehicleId);
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    expect(preview.tax_unconfirmed_purchase_id).toBe(purchaseId);
    const refused = await finalize(saleId).expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_TAX_BASIS_UNCONFIRMED');
    await post(`/api/vehicle-purchases/${purchaseId}/tax-basis`, {
      tax_basis: 'VAT_SHOWN',
    }).expect(201);
    const { invoice } = (await finalize(saleId).expect(201)).body;
    expect(invoice.tax_mode).toBe('STANDARD');
  });

  it('keeps the confirmation inside the tenant', async () => {
    const id = await draftPurchase('OTHERTEN', {});
    await request(http())
      .post(`/api/vehicle-purchases/${id}/tax-basis`)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .send({ tax_basis: 'VAT_SHOWN' })
      .expect(404);
  });

  const setActiveSite = async (siteId: string) => {
    const user = await suite.basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${suite.tenantId}` },
    });
    await suite.basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });
  };

  /** Moves the car to a second site and works there; the purchase stays at the site that received it. */
  async function moveToOtherSite(vehicleId: string, code: string) {
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
    });
    const target = await suite.createAdditionalLotSite({
      code,
      grantMembership: true,
    });
    await post(`/api/vehicle-stock/${vehicleId}/move-site`, {
      toSiteId: target.site.id,
      toLocationId: target.lot.id,
      expectedLocationId: vehicle.location_id,
    }).expect(201);
    await setActiveSite(target.site.id);
  }

  const backToMainSite = async () => {
    const main = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, code: 'MAIN' },
    });
    await setActiveSite(main.id);
  };

  it('still asks for the tax type of old stock that was moved to another site', async () => {
    const { purchaseId, vehicleId } = await stock('MOVEDOLD', {
      tax_basis: 'DEALER_MARGIN',
    });
    await suite.prisma.vehiclePurchase.updateMany({
      where: { id: purchaseId, tenant_id: suite.tenantId },
      data: { tax_basis: null },
    });
    await moveToOtherSite(vehicleId, 'TAX-OLD');
    try {
      const saleId = await draftSale(vehicleId);
      const preview = await get(`/api/vehicle-sales/${saleId}`);
      expect(preview.tax_unconfirmed_purchase_id).toBe(purchaseId);
      const refused = await finalize(saleId).expect(422);
      expect(refused.body.code).toBe('VEHICLE_SALE_TAX_BASIS_UNCONFIRMED');
      await post(`/api/vehicle-purchases/${purchaseId}/tax-basis`, {
        tax_basis: 'DEALER_MARGIN',
      }).expect(201);
      await finalize(saleId).expect(201);
    } finally {
      await backToMainSite();
    }
  });

  it('deducts the shown input VAT of a car that was moved to another site', async () => {
    const { vehicleId } = await stock('MOVEDVAT', { tax_basis: 'VAT_SHOWN' });
    await moveToOtherSite(vehicleId, 'TAX-VAT');
    try {
      const saleId = await draftSale(vehicleId);
      const preview = await get(`/api/vehicle-sales/${saleId}`);
      expect(Number(preview.cost_basis_preview)).toBe(10000);
      expect(Number(preview.gross_profit_preview)).toBe(5000);
      await finalize(saleId).expect(201);
      const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
        where: { id: saleId, tenant_id: suite.tenantId },
      });
      expect(sale.input_vat_snapshot?.toFixed(2)).toBe('2000.00');
    } finally {
      await backToMainSite();
    }
  });

  it('keeps the tax type answered while the car was sold, after it is taken back', async () => {
    const { vehicleId, purchaseId } = await stock('TAKEBACK', {
      tax_basis: 'DEALER_MARGIN',
    });
    const saleId = await draftSale(vehicleId);
    const invoiceId = (await finalize(saleId).expect(201)).body.invoice
      .id as string;
    // Sold before the question existed.
    await suite.prisma.vehiclePurchase.updateMany({
      where: { id: purchaseId, tenant_id: suite.tenantId },
      data: { tax_basis: null },
    });

    await post(`/api/vehicle-purchases/${purchaseId}/tax-basis`, {
      tax_basis: 'VAT_SHOWN',
    }).expect(201);
    const { date } = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: suite.tenantId },
      select: { date: true },
    });
    const creditId = (
      await post(`/api/invoices/${invoiceId}/credit-notes`, {
        date: date.toISOString().slice(0, 10),
        reason: 'Rücktritt',
        mode: 'FULL',
      }).expect(201)
    ).body.id as string;
    await post(`/api/credit-notes/${creditId}/finalize`, {
      expectedVersion: 1,
      idempotencyKey: `aut-3579-${invoiceId}`,
    }).expect(201);
    await post(`/api/vehicle-sales/${saleId}/reverse`).expect(201);

    const next = await finalize(await draftSale(vehicleId)).expect(201);
    expect(next.body.invoice.tax_mode).toBe('STANDARD');
    expect(Number(next.body.invoice.total_tax)).toBe(3000);
  });

  it('leaves a bought-back car margin stock when its earlier purchase is answered', async () => {
    const first = await stock('BUYBACK', { tax_basis: 'DEALER_MARGIN' });
    await finalize(await draftSale(first.vehicleId)).expect(201);
    // The first purchase dates from before the question existed.
    await suite.prisma.vehiclePurchase.updateMany({
      where: { id: first.purchaseId, tenant_id: suite.tenantId },
      data: { tax_basis: null },
    });
    const again = await draftPurchase('BUYBACK', {
      ...privateSeller(),
      customer_id: suite.buyerId,
    });
    await post(`/api/vehicle-purchases/${again}/receive`, {
      confirm_stock_data_overwrite: true,
    }).expect(201);

    await post(`/api/vehicle-purchases/${first.purchaseId}/tax-basis`, {
      tax_basis: 'VAT_SHOWN',
    }).expect(201);

    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: first.vehicleId, tenant_id: suite.tenantId },
    });
    expect(vehicle.tax_scheme).toBe('MARGIN');
  });

  it.each([
    ['margin', 'LSTMRG', 'DEALER_MARGIN', 'MARGIN', 200],
    ['standard', 'LSTSTD', 'VAT_SHOWN', 'STANDARD', 422],
  ])(
    'starts the listing of a %s car with its tax type and guards a margin advert',
    async (_name, tag, tax_basis, display, marginStatus) => {
      const { purchaseId, vehicleId } = await stock(tag, { tax_basis });
      const created = await post(`/api/vehicle-stock/${vehicleId}/listing`, {
        id: randomUUID(),
        expected_stock_purchase_id: purchaseId,
      }).expect(201);
      expect(created.body.price_display.vat_display).toBe(display);
      const patched = await request(http())
        .patch(`/api/vehicle-stock/${vehicleId}/listing`)
        .set('Authorization', auth())
        .send({ expected_revision: 1, vat_display: 'MARGIN' })
        .expect(marginStatus);
      if (marginStatus === 422) {
        expect(patched.body.code).toBe('VEHICLE_LISTING_MARGIN_NOT_APPLICABLE');
      }
    },
  );

  /** AUT-3330: the tax case of a sale to a company abroad. */
  const foreignCompany = async (tag: string, country: string) =>
    (
      await suite.prisma.customer.create({
        data: {
          tenant_id: suite.tenantId,
          type: 'COMPANY',
          company_name: `Autohaus ${tag}`,
          first_name: 'Erika',
          last_name: 'Muster',
          email: `${tag}@abroad.test`,
          // Above EUR 10,000 an Austrian invoice to a business needs its VAT number.
          vat_id: country === 'DE' ? 'DE123456789' : 'CHE123456788',
          address_street: 'Autostraße 1',
          address_zip: '10115',
          address_city: 'Stadt',
          address_country: country,
        },
      })
    ).id;

  const setTaxCase = (saleId: string, body: object) =>
    request(http())
      .put(`/api/vehicle-sales/${saleId}/tax-case`)
      .set('Authorization', auth())
      .send(body);

  const draftSaleTo = async (vehicleId: string, customerId: string) =>
    (
      await post('/api/vehicle-sales', {
        vehicle_id: vehicleId,
        customer_id: customerId,
        sale_price: 18000,
      }).expect(201)
    ).body.id as string;

  it('never sells a margin car tax-free', async () => {
    const { vehicleId } = await stock('TCMARG', privateSeller());
    const saleId = await draftSaleTo(
      vehicleId,
      await foreignCompany('margin', 'CH'),
    );
    const refused = await setTaxCase(saleId, { taxCase: 'EXPORT' }).expect(422);
    expect(refused.body.missingFields).toEqual(['margin_scheme']);
  });

  it('starts domestic again when the buyer of the draft changes', async () => {
    const { vehicleId } = await stock('TCSWAP', { tax_basis: 'VAT_SHOWN' });
    const saleId = await draftSaleTo(
      vehicleId,
      await foreignCompany('swap', 'CH'),
    );
    await setTaxCase(saleId, { taxCase: 'EXPORT' }).expect(200);
    await request(http())
      .patch(`/api/vehicle-sales/${saleId}`)
      .set('Authorization', auth())
      .send({ customer_id: suite.buyerId })
      .expect(200);
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
    });
    expect(sale.tax_case).toBe('DOMESTIC');
    expect(sale.tax_case_evidence).toBeNull();
  });

  it('exports a standard-VAT car without VAT and states the export on the invoice', async () => {
    const { vehicleId } = await stock('TCEXP', { tax_basis: 'VAT_SHOWN' });
    const saleId = await draftSaleTo(
      vehicleId,
      await foreignCompany('export', 'CH'),
    );
    await setTaxCase(saleId, { taxCase: 'EXPORT' }).expect(200);
    // Like every other line, the tax-free sale needs its revenue account before it can be issued.
    const profile =
      await suite.prisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenantId },
      });
    await suite.prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id, tenant_id: suite.tenantId },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as object[]),
          {
            sourceCategoryKey: 'tax_case:EXPORT',
            sourceCategoryLabel: 'Export',
            taxMode: 'STANDARD',
            taxRate: '0.00',
            revenueAccount: '4300',
            taxTreatment: 'automatic',
          },
        ],
      },
    });
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    expect(Number(preview.vat_preview)).toBe(0);
    expect(Number(preview.net_price_preview)).toBe(18000);
    const { invoice } = (await finalize(saleId).expect(201)).body;
    expect(Number(invoice.total_tax)).toBe(0);
    expect(Number(invoice.total_gross)).toBe(18000);
    const stored = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id, tenant_id: suite.tenantId },
    });
    expect(stored.tax_case).toBe('EXPORT');
    expect(stored.snapshot).toMatchObject({
      tax_case: { legal_text: 'Steuerfreie Ausfuhrlieferung' },
    });
    // AUT-4789: the contract freezes the invoice's amounts and note.
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId, tenant_id: suite.tenantId },
    });
    expect(sale.kaufvertrag_signing_facts).toMatchObject({
      contract: {
        vat: {
          rate: '0',
          net: '18000.00',
          tax: '0.00',
          tax_free_note: 'Steuerfreie Ausfuhrlieferung',
        },
      },
    });
  });
});
