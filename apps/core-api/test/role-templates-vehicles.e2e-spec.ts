/**
 * AUT-4919: a member who holds only a copy of the CAR_SALES or VEHICLE_DISPOSITION template plays the persona's
 * main task over HTTP without a refused step, with the reads the web pages load for it.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import sharp from 'sharp';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { addCalendarDays } from '../src/sales/helpers/invoice-number.helpers.js';
import { registerVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import { VEHICLE_MEDIA_STORAGE } from '../src/vehicle-stock/vehicle-media/vehicle-media.storage.js';
import {
  createAustrianProvider,
  deleteAustrianRegisterData,
  setUpAustrianRegister,
} from './helpers/austrian-register-fixtures.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  expectOk,
  setupRoleTemplateTenant,
  type RoleTemplateTenant,
} from './helpers/role-template-suite.js';
import { teardownVehicleSaleSuite } from './helpers/vehicle-sale-teardown.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import { InMemoryVehicleMediaStorage } from './support/in-memory-vehicle-media-storage.js';

jest.setTimeout(180_000);

const today = viennaToday();

function vin(tag: string) {
  return `WVWZZZ${tag}${randomUUID().replaceAll('-', '')}`
    .toUpperCase()
    .replace(/[IOQ]/g, 'X')
    .slice(0, 17);
}

describe('Ready-made vehicle roles (AUT-4919, e2e)', () => {
  const austria = createAustrianProvider();
  const mediaStorage = new InMemoryVehicleMediaStorage();
  let app: INestApplication;
  let suite: RoleTemplateTenant;
  let registerId: string;
  let vendorId: string;

  beforeAll(async () => {
    registerVehicleMediaPurgeStorage(mediaStorage);
    app = await createE2eApp(
      (builder) =>
        austria
          .configure(builder)
          .overrideProvider(VEHICLE_MEDIA_STORAGE)
          .useValue(mediaStorage),
      { productionErrorFilter: true },
    );
    installFakeInvoiceArchiveStorage(app);
    // The sales contract is archived as a plain immutable object, which the invoice fake does not cover.
    const storage = app.get(PdfStorage);
    const archive = createInMemoryPdfArchive();
    jest
      .spyOn(storage, 'publishImmutableObject')
      .mockImplementation(
        (input) => archive.publishImmutableObject(input) as never,
      );
    jest
      .spyOn(storage, 'readImmutableObjectByKey')
      .mockImplementation(
        (input) => archive.readImmutableObjectByKey(input) as never,
      );
    jest
      .spyOn(storage, 'readImmutableObjectGeneration')
      .mockImplementation(
        (input) => archive.readImmutableObjectGeneration(input) as never,
      );
    suite = await setupRoleTemplateTenant(app);
    const { prisma, tenantId } = suite;
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      includeVehicleMargin: true,
    });
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_ACP_RKSV },
    });
    registerId = await setUpAustrianRegister(
      app,
      suite.adminToken,
      suite.siteId,
    );
    // The salesperson list of the sale form needs an entry.
    await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Demo Verkauf', role: 'OTHER' },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Demo Vehicle Vendor',
          email: 'vendor-aut4919@test.invalid',
          account_number: 'VC-4919',
        },
      })
    ).id;
  });

  afterAll(async () => {
    // The generic cleanup removes employees before the orders that name them as seller.
    await suite.prisma.vehicleOrder.updateMany({
      data: { seller_employee_id: null },
    });
    await deleteAustrianRegisterData(suite.basePrisma, suite.tenantId);
    await teardownVehicleSaleSuite(
      app,
      suite.basePrisma,
      suite.tenantId,
      undefined,
    );
    austria.restoreEnv();
  });

  /** Requests of one member; every call must succeed. */
  function session(bearer: string) {
    const raw = (
      method: 'get' | 'post' | 'patch' | 'put' | 'delete',
      path: string,
      body?: object,
    ) => {
      const req = request(app.getHttpServer())
        [method](`/api${path}`)
        .set('Authorization', bearer);
      return body ? req.send(body) : req;
    };
    return {
      raw,
      get: async (path: string) => (await expectOk(raw('get', path))).body,
      post: async (path: string, body: object = {}) =>
        (await expectOk(raw('post', path, body))).body,
      patch: async (path: string, body: object) =>
        (await expectOk(raw('patch', path, body))).body,
      put: async (path: string, body: object) =>
        (await expectOk(raw('put', path, body))).body,
      del: async (path: string, body?: object) =>
        (await expectOk(raw('delete', path, body))).body,
    };
  }

  /** A received stock car, bought by the admin. */
  async function receiveStockVehicle(
    price: number,
    taxBasis = 'DEALER_MARGIN',
  ) {
    const admin = session(suite.admin);
    const purchase = await admin.post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendorId,
      tax_basis: taxBasis,
      vin: vin('ST'),
      make: 'Volkswagen',
      model: 'Golf',
      year: 2019,
      purchase_price: price,
    });
    const received = await admin.post(
      `/vehicle-purchases/${purchase.id}/receive`,
    );
    return received.vehicle_id as string;
  }

  it('CAR_SALES sells a stock car with a trade-in, takes the money at the register and keeps the customer record', async () => {
    const member = await suite.templateMember('CAR_SALES');
    const me = session(member.bearer);
    // VAT shown on the purchase: a standard-VAT sale, which takes further positions.
    const stockVehicleId = await receiveStockVehicle(10000, 'VAT_SHOWN');

    // Start of the day: site, sellers, custom fields, search.
    await me.get('/me/sites');
    const sellers = await me.get('/employees?page=1&limit=100');
    const sellerId = sellers.data[0].id as string;
    await me.get('/custom-fields/definitions?entity=CUSTOMER');
    await me.get('/custom-fields/definitions?entity=VEHICLE');

    // Customer and trade-in vehicle.
    await me.get('/customers?search=Kaufinteressent');
    await me.get('/customers/duplicate-check?phone=%2B436601234567');
    const customer = await me.post('/customers', {
      type: 'PRIVATE',
      first_name: 'Demo',
      last_name: 'Kaufinteressent',
      email: `buyer-${randomUUID()}@test.invalid`,
      address_street: 'Musterweg 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    });
    await me.get(`/customers/${customer.id}`);
    await me.patch(`/customers/${customer.id}`, { phone: '+436601234567' });
    const tradeInVin = vin('TR');
    await me.get(`/vehicles/identity-lookup?vin=${tradeInVin}`);
    const tradeInCar = await me.post('/vehicles', {
      customer_id: customer.id,
      vin: tradeInVin,
      make: 'Skoda',
      model: 'Octavia',
      year: 2016,
    });
    await me.get(`/vehicles/${tradeInCar.id}`);
    await me.patch(`/vehicles/${tradeInCar.id}`, { color: 'Blau' });
    await me.get(`/vehicles?search=Octavia`);
    await me.get(`/vehicles/${tradeInCar.id}/mileage`);
    await me.get(`/vehicles/${tradeInCar.id}/notices`);
    await me.get(`/vehicles/${tradeInCar.id}/inspection-records`);

    // Valuation.
    await me.get(`/vehicles/${tradeInCar.id}/valuations`);
    const quote = await me
      .raw('post', `/vehicles/${tradeInCar.id}/valuations`, {
        valuationType: 'MARKET_VALUE',
        mileageKm: 98000,
        condition: 'ROADWORTHY_AVERAGE',
        requestedAsOf: today,
        currency: 'EUR',
      })
      .set('Idempotency-Key', randomUUID());
    // No valuation provider is configured here: the quote is answered, not refused.
    expect(quote.status).toBe(422);

    // Stock search and vehicle detail.
    await me.get('/vehicle-stock?search=Golf');
    await me.get('/search?q=Golf');
    const detail = await me.get(`/vehicle-stock/${stockVehicleId}`);
    expect(detail.cost_basis ?? null).toBeNull();
    await me.get(`/vehicle-stock/${stockVehicleId}/equipment`);
    await me.get('/vehicle-equipment-options');
    await me.get(`/vehicle-stock/${stockVehicleId}/photos`);
    await me.get(`/vehicle-stock/${stockVehicleId}/listing`);
    await me.get(`/vehicle-stock/${stockVehicleId}/listing/price-history`);
    await me.get(`/vehicle-stock/${stockVehicleId}/nova-status`);
    await me.get(`/vehicles/${stockVehicleId}/notices?status=OPEN`);
    await me.get(`/vehicles/${stockVehicleId}/parties`);
    await me.get('/vehicle-stock/gewaehrleistung-due?endsWithinDays=90');

    // Test drive with protocol.
    const drive = await me.post(
      `/vehicle-stock/${stockVehicleId}/test-drives`,
      {
        customerId: customer.id,
        driverName: 'Demo Kaufinteressent',
        startsAt: new Date(Date.now() - 3_600_000).toISOString(),
        endsAt: new Date().toISOString(),
        plate: 'W-PROBE1',
        licenceChecked: true,
      },
    );
    await me.get(`/vehicle-stock/${stockVehicleId}/test-drives`);
    await me.get(`/vehicle-stock/test-drives/${drive.id}`);

    // New car order.
    await me.get('/vehicle-orders?page=1&limit=25');
    await me.get('/vendors?page=1&limit=25');
    const order = await me.post('/vehicle-orders', {
      make: 'Volkswagen',
      model: 'ID.3',
      vendor_id: vendorId,
      list_price_net: 30000,
    });
    await me.patch(`/vehicle-orders/${order.id}`, { color: 'Weiss' });
    await me.put(`/vehicle-orders/${order.id}/customer`, {
      customer_id: customer.id,
      agreed_price_gross: 36000,
      seller_employee_id: sellerId,
    });
    await me.post(`/vehicle-orders/${order.id}/order`, {
      ordered_on: today,
    });
    await me.post(`/vehicle-orders/${order.id}/dates`, {
      kind: 'PROMISED',
      date: addCalendarDays(today, 60),
    });
    await me.get(`/vehicle-orders/${order.id}`);
    const dropped = await me.post('/vehicle-orders', {
      make: 'Volkswagen',
      model: 'Polo',
    });
    await me.post(`/vehicle-orders/${dropped.id}/cancel`, {
      reason: 'Kunde hat abgesagt',
    });

    // NoVA.
    await me.post('/vehicles/nova/calculate', {
      co2GramsPerKm: 121,
      emissionCycle: 'WLTP',
      netPriceEuro: 30000,
      driveType: 'ICE',
      taxableEventDate: today,
    });

    // Sales contract with trade-in.
    const sale = await me.post('/vehicle-sales', {
      vehicle_id: stockVehicleId,
      customer_id: customer.id,
      sale_price: 20000,
      seller_employee_id: sellerId,
    });
    await me.patch(`/vehicle-sales/${sale.id}`, { sale_price: 19900 });
    const withTradeIn = await me.put(`/vehicle-sales/${sale.id}/trade-in`, {
      vin: tradeInVin,
      make: 'Skoda',
      model: 'Octavia',
      year: 2016,
      mileage: 98000,
      first_registration_date: addCalendarDays(today, -10 * 365),
      allowance: 5000,
    });
    expect(Number(withTradeIn.amount_due_preview)).toBe(14900);
    await me.get(`/vehicle-sales/${sale.id}/trade-in-value`);
    await me.get(`/vehicle-sales/${sale.id}/accessories`);
    await me.get(`/vehicle-sales/${sale.id}/tax-case`);
    await me.get(`/vehicle-sales/${sale.id}/nova-line`);
    await me.patch(`/vehicle-sales/${sale.id}`, {
      contract_concluded_at: today,
      handed_over_at: today,
    });
    await me.post(`/vehicle-sales/${sale.id}/kaufvertrag/pdf`);
    await me.get(`/vehicle-sales/${sale.id}/kaufvertrag/pdf`);
    await me.post(`/vehicle-sales/${sale.id}/lines`, {
      line_type: 'REGISTRATION_FEE',
      description: 'Anmeldung',
      quantity: 1,
      unit_price_gross: 100,
    });
    await me.get(`/vehicle-sales/${sale.id}`);

    // A second contract that falls through: trade-in taken off again, then cancelled.
    const lost = await me.post('/vehicle-sales', {
      vehicle_id: await receiveStockVehicle(7000),
      customer_id: customer.id,
      sale_price: 9000,
    });
    await me.put(`/vehicle-sales/${lost.id}/trade-in`, {
      vin: vin('LT'),
      make: 'Seat',
      model: 'Ibiza',
      year: 2015,
      allowance: 1000,
    });
    await me.del(`/vehicle-sales/${lost.id}/trade-in`);
    await me.post(`/vehicle-sales/${lost.id}/cancel`, {
      reason: 'Kunde hat abgesagt',
    });

    // Down payment, paid at the register.
    await me.get(`/down-payments?vehicleSaleId=${sale.id}`);
    const downPayment = await me.post('/down-payments', {
      vehicleSaleId: sale.id,
      amount: 1000,
    });
    await me.get(`/sites/${suite.siteId}/cash-registers`);
    const register = `/sites/${suite.siteId}/register-payments`;
    const pay = async (
      invoiceId: string,
      amount: string,
      by: 'cash' | 'card',
    ) => {
      await me.get(`${register}/options?invoiceId=${invoiceId}`);
      const opened = await me.post(`${register}/registers/${registerId}`, {
        idempotencyKey: randomUUID(),
        invoiceIds: [invoiceId],
      });
      const paid = await me.post(`${register}/${opened.id}/pay`, {
        lines: [{ invoiceId, amount }],
        cashAmount: by === 'cash' ? amount : '0.00',
        cardAmount: by === 'card' ? amount : '0.00',
      });
      await me.get(`${register}/${paid.id}`);
      await me.get(`${register}?invoiceId=${invoiceId}`);
      await expectOk(
        me.raw('post', `${register}/${paid.id}/receipt/print`, {
          format: 'THERMAL',
        }),
      );
    };
    await pay(downPayment.invoiceId as string, '1000.00', 'cash');

    // Finalize and take the rest.
    const finalized = await me.post(`/vehicle-sales/${sale.id}/finalize`);
    const invoiceId = finalized.invoice.id as string;
    await me.post(`/invoices/${invoiceId}/pdf`);
    await expectOk(me.raw('get', `/invoices/${invoiceId}/pdf`));
    await me.get(`/vehicle-sales/${sale.id}`);
    await me.get(`/vehicle-sales/${sale.id}/reversal`);
    const settlement = await me.get(`/invoices/${invoiceId}/settlement`);
    // Cash of this size asks for the money-laundering check; the rest goes by card.
    await pay(invoiceId, settlement.outstanding as string, 'card');

    // Consent, note, holder change.
    await me.get(`/customers/${customer.id}/consent-texts`);
    const preferences = await me.get(
      `/customers/${customer.id}/communication-preferences`,
    );
    await me.post(`/customers/${customer.id}/communication-events`, {
      expected_revision: preferences.revision,
      idempotency_key: randomUUID(),
      channel: 'EMAIL',
      purpose: 'NEWSLETTER',
      status: 'GRANTED',
      basis: 'CONSENT',
      source: 'PROFILE',
      contact_address: customer.email,
      text_version: 'mkt-v1',
      text_language: 'de',
      text_snapshot: 'Zustimmung zum Newsletter per E-Mail.',
    });
    await me.get(`/customers/${customer.id}/communication-history`);
    await me.get(`/customers/${customer.id}/advertising-block`);
    const note = await me.post(`/customers/${customer.id}/notes`, {
      body: 'Probefahrt gefahren, Vertrag unterschrieben.',
    });
    await me.patch(`/customers/${customer.id}/notes/${note.id}/pin`, {
      pinned: true,
    });
    await me.get(`/customers/${customer.id}/notes`);
    await me.get(`/customers/${customer.id}/activity`);
    const nextHolder = await me.post('/customers', {
      type: 'COMPANY',
      company_name: 'Demo Leasing GmbH',
    });
    // Holder change of a customer's car: the current owner ends today, the next one starts.
    const familyCar = await me.post('/vehicles', {
      customer_id: customer.id,
      vin: vin('FC'),
      make: 'Volkswagen',
      model: 'Polo',
    });
    // Owned for a while: a party cannot start and end on the same day.
    await suite.prisma.vehicleParty.updateMany({
      where: { vehicle_id: familyCar.id as string },
      data: { valid_from: new Date(addCalendarDays(today, -30)) },
    });
    const parties = await me.get(`/vehicles/${familyCar.id}/parties`);
    const owner = parties.data.find(
      (party: { role: string; valid_to: string | null }) =>
        party.role === 'OWNER' && !party.valid_to,
    );
    await me.patch(`/vehicles/${familyCar.id}/parties/${owner.id}`, {
      valid_to: today,
    });
    await me.post(`/vehicles/${familyCar.id}/parties`, {
      customer_id: nextHolder.id,
      role: 'OWNER',
      valid_from: today,
    });
    await me.get(`/vehicles/${familyCar.id}/parties`);
  });

  it('CAR_SALES: no parts stock correction, no purchase price and no margin', async () => {
    const me = session((await suite.templateMember('CAR_SALES')).bearer);
    await me
      .raw('post', `/inventory/${randomUUID()}/adjust`, {
        quantityDelta: 1,
        reason: 'Korrektur',
      })
      .expect(403);
    await me.raw('get', '/vehicle-stock/reports/margin').expect(403);
    await me.raw('get', '/vehicle-stock/reports/stock-age').expect(403);
    await me.raw('get', '/vehicle-purchases').expect(403);
  });

  it('VEHICLE_DISPOSITION orders, buys, prepares, lists, moves and books costs on a car', async () => {
    const { prisma, tenantId } = suite;
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: suite.siteId },
    });
    const secondSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'LOT2',
        name: 'Zweiter Platz',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
      },
    });
    const secondLot = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: secondSite.id,
        code: 'LOT2-CARS',
        name: 'Stellplatz 2',
        type: 'vehicle_lot',
      },
    });
    const member = await suite.templateMember('VEHICLE_DISPOSITION', [
      suite.siteId,
      secondSite.id,
    ]);
    const me = session(member.bearer);

    await me.get('/me/sites');
    await me.get('/custom-fields/definitions?entity=VEHICLE');

    // Manufacturer order.
    await me.get('/vendors?page=1&limit=25');
    const vendor = await me.post('/vendors', {
      name: 'Demo Importeur',
      email: `importer-${randomUUID()}@test.invalid`,
    });
    await me.get(`/vendors/${vendor.id}`);
    const order = await me.post('/vehicle-orders', {
      make: 'Volkswagen',
      model: 'ID.4',
      vendor_id: vendor.id,
      expected_purchase_price_net: 25000,
    });
    await me.post(`/vehicle-orders/${order.id}/order`, { ordered_on: today });
    await me.post(`/vehicle-orders/${order.id}/dates`, {
      kind: 'EXPECTED',
      date: addCalendarDays(today, 30),
    });
    await me.patch(`/vehicle-orders/${order.id}`, {
      supplier_order_number: 'HB-1',
    });
    await me.get(`/vehicle-orders/${order.id}`);
    await me.get('/vehicle-orders?page=1&limit=25');
    const orderCustomer = await me.post('/customers', {
      type: 'PRIVATE',
      first_name: 'Demo',
      last_name: 'Besteller',
    });
    await me.put(`/vehicle-orders/${order.id}/customer`, {
      customer_id: orderCustomer.id,
      agreed_price_gross: 42000,
    });
    await expectOk(
      me
        .raw('post', `/vehicle-orders/${order.id}/documents`)
        .field('signed_on', today)
        .attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), 'order.pdf'),
    );
    const dropped = await me.post(`/vehicle-orders/${order.id}/copy`);
    await me.post(`/vehicle-orders/${dropped.id}/cancel`, {
      reason: 'Doppelt angelegt',
    });

    // Vehicle purchase: create and receive.
    const purchaseVin = vin('DP');
    await me.get(`/vehicle-purchases/vin-check?vin=${purchaseVin}`);
    await me.get('/customers?search=Demo');
    const purchase = await me.post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendor.id,
      tax_basis: 'DEALER_MARGIN',
      vin: purchaseVin,
      make: 'Volkswagen',
      model: 'ID.4',
      year: 2022,
      purchase_price: 15000,
    });
    await me.get(`/vehicle-purchases/${purchase.id}`);
    await me.patch(`/vehicle-purchases/${purchase.id}`, { mileage: 12000 });
    const received = await me.post(`/vehicle-purchases/${purchase.id}/receive`);
    const vehicleId = received.vehicle_id as string;
    await me.get('/vehicle-purchases');
    await me.get(`/vehicle-purchases/${purchase.id}/purchase-contract`);
    const draft = await me.post('/vehicle-purchases', {
      seller_type: 'VENDOR',
      vendor_id: vendor.id,
      vin: vin('DR'),
      make: 'Skoda',
      model: 'Fabia',
      year: 2020,
      purchase_price: 5000,
    });
    await me.del(`/vehicle-purchases/${draft.id}`);

    // Stock data, equipment, photos.
    await me.get('/vehicle-stock?search=ID');
    await me.get(`/vehicle-stock/${vehicleId}`);
    await me.patch(`/vehicle-stock/${vehicleId}`, {
      mileage: 12100,
      color: 'Grau',
      key_number: 'S-1',
    });
    await me.patch(`/vehicles/${vehicleId}`, {
      first_registration_date: addCalendarDays(today, -5 * 365),
      fuel_type: 'Elektro',
      power_kw: 150,
    });
    await me.get('/vehicle-equipment-options');
    await me.get(`/vehicle-stock/${vehicleId}/equipment`);
    await me.put(`/vehicle-stock/${vehicleId}/equipment`, {
      selections: [],
      free_text_lines: ['Winterreifen'],
    });
    const image = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#334455' },
    })
      .jpeg()
      .toBuffer();
    const upload = async () =>
      (
        await expectOk(
          me
            .raw('post', `/vehicle-stock/${vehicleId}/photos`)
            .attach('file', image, 'car.jpg'),
        )
      ).body as { id: string };
    const first = await upload();
    const second = await upload();
    await me.put(`/vehicle-stock/${vehicleId}/photos/reorder`, {
      mediaIds: [second.id, first.id],
    });
    await me.post(`/vehicle-stock/${vehicleId}/photos/${second.id}/set-cover`);
    await me.get(`/vehicle-stock/${vehicleId}/photos`);
    await expectOk(
      me.raw('get', `/vehicle-stock/${vehicleId}/photos/${first.id}/content`),
    );

    // Listing and export.
    await me.get(`/vehicle-stock/${vehicleId}/listing`);
    await me.post(`/vehicle-stock/${vehicleId}/listing`, {
      id: randomUUID(),
      expected_stock_purchase_id: purchase.id,
    });
    await me.patch(`/vehicle-stock/${vehicleId}/listing`, {
      expected_revision: 1,
      description: 'Synthetisches Inserat.',
      price_gross_eur: 21990,
      vat_display: 'STANDARD',
      nova_included_confirmed: true,
      mandatory_fees_included_confirmed: true,
      photo_ids: [second.id],
      portal_category: 'Car.Limousine',
      export_assertion_damage_free: true,
      export_assertion_metallic: false,
      export_assertion_guarantee: false,
      export_assertion_jahreswagen: false,
      export_assertion_recommendation: false,
      export_assertion_demo_vehicle: false,
    });
    await me.get(
      `/vehicle-stock/${vehicleId}/listing/price-check?price_gross_eur=21990`,
    );
    await me.get(`/vehicle-stock/${vehicleId}/listing/price-history`);
    await me.patch(`/vehicle-stock/${vehicleId}/listing/channels/MOBILE_DE`, {
      expected_revision: 2,
      desired_state: 'ACTIVE',
    });
    await me.get(`/vehicle-stock/${vehicleId}/listing/export/validate`);
    await expectOk(
      me.raw(
        'get',
        `/vehicle-stock/${vehicleId}/listing/export/download?profile=MOBILE_DE_REFERENCE_V1`,
      ),
    );
    await me.del(`/vehicle-stock/${vehicleId}/photos/${first.id}`);

    // Arrival check of the delivered car.
    await me.get('/vehicle-arrival-checks/candidates');
    await me.post('/vehicle-arrival-checks', {
      client_request_id: randomUUID(),
      vehicle_id: vehicleId,
      mileage: 12100,
    });
    await me.get(`/vehicle-arrival-checks/vehicle/${vehicleId}`);
    await me.get('/vehicle-arrival-checks/claims');
    await me.post(`/vehicle-stock/${vehicleId}/nova-status`, {
      status: 'NOT_PAID',
    });

    // Record and reverse a cost.
    const cost = await me.post(`/vehicle-stock/${vehicleId}/costs`, {
      category: 'PAINT',
      amount: 240,
      supplier: 'Lackiererei',
    });
    await me.post(`/vehicle-stock/${vehicleId}/costs/${cost.id}/reverse`);
    const withCosts = await me.get(`/vehicle-stock/${vehicleId}`);
    expect(Number(withCosts.cost_basis)).toBe(15000);
    await me.get('/vehicle-stock/reports/stock-age');

    // Inspection record and notices of the received car.
    const record = await me.post(`/vehicles/${vehicleId}/inspection-records`, {
      inspection_type: 'PICKERL_57A',
      inspected_on: today,
      plaketten_valid_until_year: new Date().getUTCFullYear() + 1,
      plaketten_valid_until_month: 6,
    });
    await me.patch(`/vehicles/${vehicleId}/inspection-records/${record.id}`, {
      plaketten_valid_until_month: 7,
    });
    await me.get(`/vehicles/${vehicleId}/inspection-records`);
    await me.get(`/vehicles/${vehicleId}/notices?status=OPEN`);

    // Preparation order.
    await me.get(`/workshop/orders?page=1&pageSize=50&vehicleId=${vehicleId}`);
    const prep = await me.post('/workshop/orders', {
      vehicleId,
      purpose: 'STOCK_PREP',
      odometer: 12100,
      notes: 'Aufbereitung',
    });
    await me.post(`/workshop/orders/${prep.id}/tasks`, {
      title: 'Aufbereitung',
    });
    await me.post(`/workshop/orders/${prep.id}/tasks`, {
      title: 'Service',
    });
    await me.get(`/workshop/orders/${prep.id}`);

    // Site move of another car: a car in preparation cannot be moved.
    const movedCarId = await receiveStockVehicle(9000);
    const before = await prisma.vehicle.findFirstOrThrow({
      where: { id: movedCarId },
    });
    await me.get(`/vehicle-stock/${movedCarId}/move-targets`);
    const moved = await me.post(`/vehicle-stock/${movedCarId}/move-site`, {
      toSiteId: secondSite.id,
      toLocationId: secondLot.id,
      expectedLocationId: before.location_id,
    });
    expect(moved.location_id).toBe(secondLot.id);
  });

  it('VEHICLE_DISPOSITION: does not finalize a sale', async () => {
    const { prisma, tenantId } = suite;
    const me = session(
      (await suite.templateMember('VEHICLE_DISPOSITION')).bearer,
    );
    const adminSale = await session(suite.admin).post('/vehicle-sales', {
      vehicle_id: await receiveStockVehicle(8000),
      customer_id: (
        await prisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Demo',
            last_name: 'Kunde',
            type: 'PRIVATE',
          },
        })
      ).id,
      sale_price: 12000,
    });
    await me.raw('post', `/vehicle-sales/${adminSale.id}/finalize`).expect(403);
  });
});
