/**
 * AUT-4919: a member who holds only a copy of the Teiledienst or Annahme template plays the whole main task over
 * HTTP, including the reads the web pages load for those steps. Preconditions are seeded with prisma.
 */
import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { RksvMode } from '@prisma/client';
import request from 'supertest';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  expectOk,
  setupRoleTemplateTenant,
  type RoleTemplateTenant,
} from './helpers/role-template-suite.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { seedTestEmployee } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(180_000);

type Method = 'get' | 'post' | 'patch' | 'put';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A weekday at least `days` ahead, 08:00 UTC: inside the workshop hours of the default settings. */
function futureWeekday(days: number): Date {
  const day = new Date(Date.now() + days * DAY_MS);
  while ([0, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  day.setUTCHours(8, 0, 0, 0);
  return day;
}

describe('Ready-made roles Teiledienst and Annahme (AUT-4919, e2e)', () => {
  let app: INestApplication;
  let suite: RoleTemplateTenant;
  const env = { ...process.env };
  const media = new Map<string, Buffer>();
  const store = (name: string, bytes: Buffer) => {
    const storageKey = `tenants/t/check-in/${name}`;
    media.set(storageKey, bytes);
    return { storageBucket: 'test-workshop-media-bucket', storageKey };
  };

  beforeAll(async () => {
    process.env.CUSTOMER_ESTIMATE_SEND_ENABLED = 'true';
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp(
      (builder) =>
        builder.overrideProvider(MechanicMediaStorage).useValue({
          uploadCheckInPhoto: (p: { objectId?: string; bytes: Buffer }) =>
            Promise.resolve(store(`${p.objectId}.jpg`, p.bytes)),
          uploadCheckInSignature: (p: { objectId?: string; bytes: Buffer }) =>
            Promise.resolve(store(`${p.objectId}.png`, p.bytes)),
          readObjectBytes: (_bucket: string, key: string) =>
            Promise.resolve(media.get(key)),
          generateSignedReadUrl: () =>
            Promise.resolve('https://example.test/photo.jpg'),
          deleteObjectIfExists: () => Promise.resolve(),
        }),
      { productionErrorFilter: true },
    );
    installFakeInvoiceArchiveStorage(app);
    suite = await setupRoleTemplateTenant(app);
    await seedReadySellerAndAccountingProfile(suite.prisma, suite.tenantId);
    // The till receipt number is typed in: no fiscal register has to be set up.
    await suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenantId },
      data: { rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE },
    });
  });

  afterAll(async () => {
    process.env = env;
    await teardownTestApp(app, suite.basePrisma);
  });

  const client = (bearer: string) => {
    const call = (method: Method, path: string) =>
      request(app.getHttpServer())
        [method](`/api${path}`)
        .set('Authorization', bearer);
    return {
      call,
      get: async (path: string) => (await expectOk(call('get', path))).body,
      post: async (path: string, body: object = {}) =>
        (await expectOk(call('post', path).send(body))).body,
      patch: async (path: string, body: object = {}) =>
        (await expectOk(call('patch', path).send(body))).body,
      put: async (path: string, body: object = {}) =>
        (await expectOk(call('put', path).send(body))).body,
    };
  };

  const payCash = (amount: string) => ({
    idempotencyKey: randomUUID(),
    method: 'CASH',
    amount,
    externalReceiptNumber: `K-${randomUUID().slice(0, 8)}`,
    externalReceiptDate: viennaToday(),
  });

  it('PARTS: looks up stock, orders, receives, sells at the counter, picks for the workshop and counts', async () => {
    const { prisma, tenantId, siteId } = suite;
    const member = await suite.templateMember('PARTS');
    const me = client(member.bearer);

    const location = { tenant_id: tenantId, site_id: siteId };
    const warehouse = await prisma.storageLocation.create({
      data: { ...location, code: 'WH-P', name: 'Lager', type: 'warehouse' },
    });
    const newBin = (code: string) =>
      prisma.storageLocation.create({
        data: {
          ...location,
          code,
          name: code,
          type: 'bin',
          parent_id: warehouse.id,
        },
      });
    const bin = await newBin('BIN-P1');
    const otherBin = await newBin('BIN-P2');
    await prisma.storageLocation.create({
      data: {
        ...location,
        code: 'TOTE-P',
        name: 'Kommissionierkiste',
        type: 'staging_tote',
        parent_id: warehouse.id,
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Teile Lieferant',
        email: 'lieferant@example.com',
        account_number: 'L4919',
      },
    });
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'P-4919',
        name: 'Bremsbelag',
        cost_price: 10,
        retail_price: 30,
      },
    });
    const customer = await seedInvoiceReadyCustomer(suite.basePrisma, tenantId);

    // Stock look-up: list, detail and the pickers of the page.
    await me.get('/me/permissions');
    await me.get('/inventory');
    await me.get('/brands');
    await me.get('/inventory/locations/tree');
    await me.get('/inventory/locations/bins');
    await me.get(`/inventory/${part.id}`);
    await me.get(`/inventory/${part.id}/stock-by-location`);
    await me.get(`/inventory/${part.id}/stock-other-sites`);
    await me.get(`/inventory/${part.id}/history`);
    await me.get(`/inventory/sku-lookup/${part.sku}`);
    await me.post('/inventory/stock-levels/bulk', {
      siteId,
      itemIds: [part.id],
    });
    await me.patch(`/inventory/${part.id}`, {
      sku: part.sku,
      name: 'Bremsbelag vorne',
      cost_price: 10,
      retail_price: 30,
    });

    // Order from the vendor and mark it as sent.
    await me.get('/vendors');
    await me.get('/purchase-orders');
    const order = await me.post('/purchase-orders', {
      vendorId: vendor.id,
      items: [{ catalogItemId: part.id, quantity: 10, unitCost: 10 }],
    });
    await me.get(`/purchase-orders/${order.id}`);
    await me.post(`/purchase-orders/${order.id}/mark-as-sent`);
    await me.get(`/purchase-orders/${order.id}/history`);
    await expectOk(me.call('get', `/purchase-orders/${order.id}/pdf`));

    // Goods receipt.
    const sent = await me.get(`/purchase-orders/${order.id}`);
    await me.post(`/purchase-orders/${order.id}/receive`, {
      items: [{ itemId: sent.items[0].id, quantity: 10, locationId: bin.id }],
    });
    await me.get(`/purchase-orders/${order.id}/receipts`);

    // The vendor's invoice for the delivery is entered as a draft (booking it is the accountant's step).
    await me.get('/purchase-invoices');
    const bill = await me.post('/purchase-invoices', {
      vendorId: vendor.id,
      vendorInvoiceNumber: 'RE-4919',
      invoiceDate: viennaToday(),
      dueDate: viennaToday(),
      items: [
        {
          purchaseOrderItemId: sent.items[0].id,
          description: 'Bremsbelag',
          quantity: 10,
          unitPrice: 10,
          taxRate: 20,
        },
      ],
    });
    await me.get(`/purchase-invoices/${bill.id}`);

    // Counter sale: order, hand over, invoice, payment.
    await me.get('/customers');
    await me.get(`/customers/${customer.id}`);
    await me.get('/sales-orders');
    const sale = await me.post('/sales-orders', {
      customer_id: customer.id,
      items: [
        {
          catalog_item_id: part.id,
          description: 'Bremsbelag',
          quantity: 2,
          unit_price: 30,
          tax_rate: 20,
        },
      ],
    });
    await me.patch(`/sales-orders/${sale.id}`, { status: 'CONFIRMED' });
    await me.get(`/sales-orders/${sale.id}`);
    await me.get(`/sales-orders/${sale.id}/parts?search=Brems`);
    await me.get('/counter-parts/demand');
    await me.get('/counter-parts/pickups');
    await me.get(`/counter-parts/orders/${sale.id}`);
    await me.post(`/sales-orders/${sale.id}/picks`);
    const preview = await me.get(`/sales-orders/${sale.id}/checkout`);
    const draft = await me.post(`/sales-orders/${sale.id}/create-invoice`);
    await me.put(`/sales/invoices/${draft.id}/finalize`);
    await me.get(`/sales/invoices/${draft.id}`);
    await me.get(`/invoices/${draft.id}/settlement`);
    await me.post(
      `/invoices/${draft.id}/settlement`,
      payCash(preview.amountToPay),
    );
    await me.post(`/invoices/${draft.id}/pdf`);
    await expectOk(me.call('get', `/invoices/${draft.id}/pdf`));
    await me.get(`/sites/${siteId}/cash-registers`);
    await expectOk(
      me.call('get', `/sales-orders/${sale.id}/document/order-confirmation`),
    );

    // Hand over on a delivery note (collective billing, billed later).
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { counter_collective_billing_enabled: true },
    });
    await prisma.customer.update({
      where: { id: customer.id },
      data: { counter_collective_billing: true },
    });
    const later = await me.post('/sales-orders', {
      customer_id: customer.id,
      items: [
        {
          catalog_item_id: part.id,
          description: 'Bremsbelag',
          quantity: 1,
          unit_price: 30,
          tax_rate: 20,
        },
      ],
    });
    await me.patch(`/sales-orders/${later.id}`, { status: 'CONFIRMED' });
    await expectOk(
      me
        .call('post', `/sales-orders/${later.id}/hand-over`)
        .set('Idempotency-Key', randomUUID())
        .send({ picked_up_by: 'Fahrer' }),
    );
    await me.get(`/sales-orders/${later.id}`);
    await expectOk(
      me.call('get', `/sales-orders/${later.id}/document/delivery-note`),
    );

    // Pick and issue a part for a workshop order.
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate: 'W-4919P',
      },
    });
    const workshopOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-P-${Date.now()}`,
        status: 'IN_PROGRESS',
        customer_id: customer.id,
        vehicle_id: vehicle.id,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: workshopOrder.id,
        title: 'Bremsen',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: part.sku,
        description: 'Bremsbelag',
        quantity: 2,
        unit_price: 30,
        catalog_item_id: part.id,
      },
    });
    const orderPath = `/workshop/orders/${workshopOrder.id}`;
    await me.get('/workshop/pick-list');
    await me.get('/workshop/part-requests');
    await me.get('/workshop/pick-staged');
    await me.get(`/workshop/pick-shortages?orderIds=${workshopOrder.id}`);
    await me.get(orderPath);
    await me.get(`${orderPath}/pick-availability`);
    await me.get(`${orderPath}/part-successors`);
    await me.get(`${orderPath}/pick-scan-code?code=${part.sku}`);
    const totes = await me.get(`${orderPath}/staging-totes`);
    await me.post(`${orderPath}/pick-parts`, {
      destinationLocationId: totes.suggestedLocationId,
      items: [{ workshopTaskLineItemId: line.id, quantity: 2 }],
    });
    await me.post(`${orderPath}/tasks/${task.id}/line-items/${line.id}/issue`, {
      quantity: 2,
    });

    // Stock correction, move and a stock count.
    await me.post(`/inventory/${part.id}/adjust`, {
      locationId: bin.id,
      quantity: -1,
      reason: 'BREAKAGE',
    });
    await me.post(`/inventory/${part.id}/move`, {
      fromLocationId: bin.id,
      toLocationId: otherBin.id,
      quantity: 1,
    });
    await me.get('/inventory-counts');
    const count = await me.post('/inventory-counts', {
      scope: 'SITE',
      effectiveDate: viennaToday(),
    });
    const opened = await me.post(`/inventory-counts/${count.id}/open`);
    for (const countLine of opened.lines) {
      await me.post(
        `/inventory-counts/${count.id}/lines/${countLine.id}/entries`,
        { quantity: Number(countLine.expectedQtySnapshot ?? 0) },
      );
    }
    await me.post(`/inventory-counts/${count.id}/complete`);
    await me.get(`/inventory-counts/${count.id}`);
    await me.get(`/inventory-counts/${count.id}/posting-preview`);
    await me.post(`/inventory-counts/${count.id}/post`);
    await expectOk(me.call('get', `/inventory-counts/${count.id}/protocol`));

    // Side work of the day: requisition, reservation, quote, walk-in, transfer, credit request, new part.
    const shortPart = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'P-4919-B',
        name: 'Bremsscheibe',
        cost_price: 20,
        retail_price: 50,
      },
    });
    const pendingLine = (catalogItemId: string, itemNo: string) =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: itemNo,
          description: 'Teil',
          quantity: 1,
          unit_price: 50,
          catalog_item_id: catalogItemId,
        },
      });
    const missingLine = await pendingLine(shortPart.id, shortPart.sku);
    const requisition = await me.post('/parts-requisitions', {
      items: [{ workshopTaskLineItemId: missingLine.id, quantity: 1 }],
    });
    await me.get('/parts-requisitions/shortages');
    await me.post(
      `/parts-requisitions/${requisition.id}/create-purchase-order`,
      {
        vendorId: vendor.id,
        items: [
          { reservationId: requisition.lines[0].reservationId, unitCost: 20 },
        ],
      },
    );
    const stockLine = await pendingLine(part.id, part.sku);
    const reservation = await me.post('/parts-reservations', {
      workshopTaskLineItemId: stockLine.id,
      quantity: 1,
      locationId: bin.id,
    });
    await me.post(`/parts-reservations/${reservation.id}/release`);
    await me.post('/sales-orders/walk-in-customer');
    const quote = await me.post('/sales-orders', {
      customer_id: customer.id,
      quote_valid_until: new Date(Date.now() + 14 * DAY_MS)
        .toISOString()
        .slice(0, 10),
      items: [
        {
          catalog_item_id: part.id,
          description: 'Bremsbelag',
          quantity: 1,
          unit_price: 30,
          tax_rate: 20,
        },
      ],
    });
    await expectOk(me.call('get', `/sales-orders/${quote.id}/quote/pdf`));
    await me.post(`/sales-orders/${quote.id}/quote/convert`);
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: (
          await prisma.site.findFirstOrThrow({ where: { id: siteId } })
        ).legal_entity_id,
        code: 'AUT4919-2',
        name: 'Zweiter Standort',
        timezone: 'Europe/Vienna',
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await me.get('/sites');
    await me.get('/stock-transfers');
    await me.post('/stock-transfers', {
      fromSiteId: siteId,
      toSiteId: otherSite.id,
      lines: [{ catalogItemId: part.id, requestedQty: 1 }],
    });
    await me.post(`/invoices/${draft.id}/credit-note-requests`, {
      reason: 'Falscher Teil',
      mode: 'FULL',
    });
    await me.post('/inventory', {
      sku: 'P-4919-NEU',
      name: 'Neuer Artikel',
      cost_price: 5,
      retail_price: 12,
    });
  });

  it('PARTS: neither sells nor buys a car', async () => {
    const me = client((await suite.templateMember('PARTS')).bearer);
    await me.call('post', '/vehicle-sales').send({}).expect(403);
    await me.call('post', '/vehicle-purchases').send({}).expect(403);
  });

  it('RECEPTION: books by phone, takes the car in, quotes, lends a loaner, stores tyres, hands over and gets paid', async () => {
    const { prisma, tenantId, siteId } = suite;
    const member = await suite.templateMember('RECEPTION');
    const me = client(member.bearer);
    // Photos and the customer's signature need the user to be linked to an employee.
    await seedTestEmployee(prisma, {
      tenantId,
      name: 'Anna Annahme',
      role: 'SERVICE_ADVISOR',
      userId: member.userId,
    });
    const admin = client(suite.admin);

    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Bay 1',
        sort_order: 1,
      },
    });
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    await prisma.workshopOnlineBookingSettings.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        public_slug: `aut4919-${randomUUID().slice(0, 8)}`,
      },
    });
    const appointmentType = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: 'Service',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    const tyreRack = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'TYRE-R',
        name: 'Reifenregal',
        type: 'customer_storage',
      },
    });
    const pdf = Buffer.from('%PDF-1.4 synthetic consent template');
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const privacyTemplate = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        customer_type: 'PRIVATE',
      },
    });
    const templateVersion =
      await prisma.privacyDeclarationTemplateVersion.create({
        data: {
          tenant_id: tenantId,
          template_id: privacyTemplate.id,
          version_number: 1,
          status: 'PUBLISHED',
          requires_resign: false,
          notice_text_version: 'dse-v1',
          consent_text_version: 'einw-v1',
          pdf_file_name: 'dse.pdf',
          pdf_size_bytes: pdf.length,
          pdf_sha256: createHash('sha256').update(pdf).digest('hex'),
          pdf_bytes: pdf,
          field_manifest: [
            {
              pdf_field: 'consent_SERVICE_REMINDER_EMAIL',
              kind: 'CONSENT',
              purpose: 'SERVICE_REMINDER',
              channel: 'EMAIL',
              required: false,
              text_snapshot: 'Service-Erinnerungen per E-Mail.',
            },
          ],
          published_at: new Date(),
        },
      });
    const loanerCar = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2022,
        plate: 'W-4919L',
      },
    });
    const loaner = await admin.post('/workshop/loaner-vehicles', {
      vehicleId: loanerCar.id,
      displayName: 'Leihwagen',
    });

    // Create the customer and the vehicle; note and consent.
    await me.get('/me/permissions');
    await me.get('/search?q=Telefon');
    await me.get('/customers');
    await me.get('/customers/duplicate-check?phone=%2B43%20660%204919001');
    const customer = await me.post('/customers', {
      type: 'PRIVATE',
      first_name: 'Petra',
      last_name: 'Telefon',
      email: 'petra@example.com',
      phone: '+43 660 4919001',
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
    });
    await me.get(`/customers/${customer.id}`);
    await me.get(`/customers/${customer.id}/activity`);
    await me.get('/vehicles/identity-lookup?vin=WVWZZZ1KZ6W491900');
    const vehicle = await me.post('/vehicles', {
      customer_id: customer.id,
      make: 'VW',
      model: 'Golf',
      year: 2022,
      vin: 'WVWZZZ1KZ6W491900',
      plate: 'W-4919R',
    });
    await me.get(`/vehicles/${vehicle.id}`);
    await me.get(`/vehicles/${vehicle.id}/parties`);
    await me.get(`/vehicles/${vehicle.id}/notices`);
    await me.get(`/vehicles/${vehicle.id}/mileage`);
    await me.get(`/vehicles/${vehicle.id}/inspection-records`);
    await me.get(`/custom-fields/definitions`);
    await me.get(`/customers/${customer.id}/notes`);
    await me.post(`/customers/${customer.id}/notes`, {
      body: 'Ruft lieber am Vormittag an',
    });
    await me.get(`/customers/${customer.id}/communication-preferences`);
    await me.get(`/customers/${customer.id}/communication-history`);
    await me.get(`/customers/${customer.id}/consent-texts`);
    await me.post(`/customers/${customer.id}/consent-grants`, {
      controller_legal_entity_id: legalEntity.id,
      expected_revision: 0,
      idempotency_key: `key-${customer.id}`,
      template_version_id: templateVersion.id,
      grants: [{ purpose: 'SERVICE_REMINDER', channel: 'EMAIL' }],
    });
    await me.get(`/customers/${customer.id}/privacy-declarations`);

    // Phone booking in the planner.
    const start = futureWeekday(2);
    const end = new Date(start.getTime() + HOUR_MS);
    const day = start.toISOString().slice(0, 10);
    await me.get(
      `/workshop/planner?from=${start.toISOString()}&to=${end.toISOString()}`,
    );
    await me.get(
      `/workshop/planner/intake-day?from=${start.toISOString()}&to=${end.toISOString()}`,
    );
    await me.get(`/workshop/planner/slots?durationMinutes=60&fromDate=${day}`);
    await me.get('/workshop/resources');
    await me.get('/workshop/settings');
    await me.get('/workshop/capacity');
    await me.get('/workshop/holidays');
    await me.get('/online-booking/appointment-types');
    await me.get('/employees');
    await me.get(`/workshop/orders/vehicle-open?vehicleId=${vehicle.id}`);
    await me.get(`/workshop/orders/last-odometer?vehicleId=${vehicle.id}`);
    await me.get(
      `/workshop/payer-proposal?vehicleId=${vehicle.id}&customerId=${customer.id}`,
    );
    const order = await me.post('/workshop/orders', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      status: 'SCHEDULED',
      bayId: bay.id,
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: end.toISOString(),
      notes: 'Bremsen quietschen',
    });
    const orderPath = `/workshop/orders/${order.id}`;
    await me.get(
      `/workshop/planner/search?q=Telefon&from=${start.toISOString()}&to=${end.toISOString()}`,
    );

    // Online booking list and accept one request.
    const requestId = randomUUID();
    const onlineStart = futureWeekday(9);
    await prisma.workshopBookingRequest.create({
      data: {
        id: requestId,
        tenant_id: tenantId,
        site_id: siteId,
        status: 'HELD',
        appointment_type_id: appointmentType.id,
        customer_name: 'Olga Online',
        email: 'olga@example.com',
        email_normalized: 'olga@example.com',
        plate: 'W 491 OL',
        plate_normalized: 'W491OL',
        phone: '+43 660 4919002',
        vehicle_label: 'VW Polo',
        message: 'Service',
        locale: 'de',
        verified_at: new Date(),
        bay_id: bay.id,
        scheduled_start_at: onlineStart,
        scheduled_end_at: new Date(onlineStart.getTime() + HOUR_MS),
        hold_expires_at: new Date(Date.now() + 6 * HOUR_MS),
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    // The planner and the week view name the customer behind a held online request.
    const holdEnd = new Date(onlineStart.getTime() + HOUR_MS);
    const planner = await me.get(
      `/workshop/planner?from=${onlineStart.toISOString()}&to=${holdEnd.toISOString()}`,
    );
    expect(JSON.stringify(planner)).toContain('Olga Online');
    const week = await me.get(
      `/workshop/capacity?weekStart=${onlineStart.toISOString().slice(0, 10)}`,
    );
    expect(JSON.stringify(week)).toContain('Olga Online');
    await me.get('/online-booking/requests');
    await me.get('/online-booking/requests/summary');
    await me.get('/online-booking/requests/history');
    await me.get('/online-booking/settings');
    await me.get(`/online-booking/requests/${requestId}/match`);
    await expectOk(
      me.call('post', `/online-booking/requests/${requestId}/accept`).send({}),
    );

    // Order with a task and lines.
    await me.get('/workshop/orders');
    await me.get(orderPath);
    // "Fahrzeug annehmen": the planned appointment becomes the accepted order.
    await me.post('/workshop/orders', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      scheduledOrderId: order.id,
      odometer: 42000,
      fuelLevel: 50,
    });
    await me.patch(orderPath, { notes: 'Bremsen vorne quietschen' });
    const task = await me.post(`${orderPath}/tasks`, { title: 'Bremsen' });
    await me.get('/labor/operations?search=Brems');
    await me.get('/inventory?search=Brems');
    await me.patch(`${orderPath}/tasks/${task.id}/line-items`, {
      expectedLineItemsVersion: 0,
      items: [
        {
          type: 'LABOR',
          itemNo: 'LAB-1',
          description: 'Bremsen prüfen',
          qty: 1,
          unitPrice: 100,
        },
      ],
    });

    // Acceptance.
    const checkInPath = `${orderPath}/check-in`;
    await me.post(checkInPath, { id: randomUUID() });

    await me.patch(checkInPath, {
      expected_revision: 1,
      items_left: 'Schirm',
      key_count: 2,
      odometer: 42010,
      fuel_level: 50,
    });
    const signatureId = randomUUID();
    let checkIn = await me.get(checkInPath);
    await expectOk(
      me
        .call('post', `${checkInPath}/media`)
        .field('client_upload_id', signatureId)
        .field('purpose', 'CHECK_IN_SIGNATURE')
        .field('expected_revision', String(checkIn.revision))
        .attach(
          'file',
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            'base64',
          ),
          { filename: 'signature.png', contentType: 'image/png' },
        ),
    );
    await me.get(`${checkInPath}/media`);
    checkIn = await me.get(checkInPath);
    await me.post(`${checkInPath}/complete`, {
      expected_revision: checkIn.revision,
      signature_media_id: signatureId,
      signed_by_name: 'Petra Telefon',
      acknowledgement_version: 'check-in-signature-v1',
      acknowledgement_locale: 'de',
      acknowledged: true,
    });
    await expectOk(me.call('get', `${checkInPath}/protocol/pdf`));

    // Estimate: create, send, advisor approval.
    const estimate = await me.post(`${orderPath}/estimates`);
    const versionId: string = estimate.versions[0].id;
    await me.get(`${orderPath}/estimates`);
    await me.get(`${orderPath}/communications`);
    await me.get('/workshop/estimates');
    await expectOk(me.call('get', `/workshop/estimates/${versionId}/preview`));
    await me.post(`/workshop/estimates/${versionId}/send`);
    const version = await me.get(`/workshop/estimates/${versionId}`);
    await me.post(`/workshop/estimates/${versionId}/follow-ups`, {
      outcome: 'REACHED',
    });
    await me.get(`/workshop/estimates/${versionId}/follow-ups`);
    await me.post(`/workshop/estimates/${versionId}/approve-advisor`, {
      decision: 'APPROVED',
      channel: 'PHONE',
      amount_quoted_gross: Number(
        version.total_gross ?? version.totalGross,
      ).toFixed(2),
      note: 'Telefonisch bestätigt',
    });

    // Loaner: book, hand out, return.
    await me.get('/workshop/loaner-vehicles');
    await me.get(
      `/workshop/loaner-vehicles/availability?from=${new Date().toISOString()}&to=${new Date(Date.now() + DAY_MS).toISOString()}`,
    );
    const booking = await me.post('/workshop/loaner-bookings', {
      loanerVehicleId: loaner.id,
      customerId: customer.id,
      workshopOrderId: order.id,
      plannedFrom: new Date(Date.now() - 60_000).toISOString(),
      plannedTo: new Date(Date.now() + DAY_MS / 2).toISOString(),
    });
    const bookingPath = `/workshop/loaner-bookings/${booking.id}`;
    await me.get('/workshop/loaner-bookings');
    await me.get(bookingPath);
    await me.get(`/workshop/loaner-vehicles/${loaner.id}/last-odometer`);
    await me.get(`/workshop/loaner-vehicles/${loaner.id}/damages`);
    await me.post(`${bookingPath}/hand-over`, {
      odometerOut: 1000,
      fuelOut: 80,
      driverLicenceChecked: true,
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    });
    await me.get(`${bookingPath}/protocol`);
    await me.get(`${bookingPath}/return-cost-preview`);
    await me.post(`${bookingPath}/return`, { odometerIn: 1100, fuelIn: 80 });
    await me.get(`${bookingPath}/charges`);

    // Tyre set check-in.
    await me.get('/tyre-sets/settings');
    await me.get('/tyre-sets/racks');
    await me.get(`/tyre-sets/bin-occupancy?locationId=${tyreRack.id}`);
    await me.get('/tyre-sets');
    await me.get(`/tyre-sets/by-vehicle/${vehicle.id}`);
    const tyreSet = await me.post('/tyre-sets', {
      customerId: customer.id,
      vehicleId: vehicle.id,
      label: 'Sommerräder',
      season: 'SUMMER',
    });
    await me.post(`/tyre-sets/${tyreSet.id}/check-in`, {
      locationId: tyreRack.id,
    });
    await me.get(`/tyre-sets/${tyreSet.id}`);

    await me.post(`/tyre-sets/${tyreSet.id}/inspect`, {
      note: 'Profil ok',
    });
    await me.post(`/tyre-sets/${tyreSet.id}/check-out`);

    // Side work of the day.
    await me.post(`/vehicles/${vehicle.id}/parties`, {
      customer_id: customer.id,
      role: 'DRIVER',
    });
    await me.get(`${orderPath}/customer-contact`);
    await me.post(`${orderPath}/customer-contact`, { outcome: 'REACHED' });
    await me.get(`${orderPath}/history`);
    await me.get(`/vehicles/${vehicle.id}/pickerl-contacts`);
    const cancelled = await me.post('/workshop/loaner-bookings', {
      loanerVehicleId: loaner.id,
      customerId: customer.id,
      plannedFrom: new Date(Date.now() + 3 * DAY_MS).toISOString(),
      plannedTo: new Date(Date.now() + 4 * DAY_MS).toISOString(),
    });
    await me.post(`/workshop/loaner-bookings/${cancelled.id}/cancel`);

    // Work done, invoice, payment and hand over.
    await me.patch(`${orderPath}/tasks/${task.id}`, { status: 'DONE' });
    await me.get(orderPath);
    await me.get(`${orderPath}/billing-preview`);
    await me.get(`/invoices/workshop-orders/${order.id}/cost-bearers`);
    await me.get(`/invoices/workshop-orders/${order.id}/payer-options`);
    await me.get(`/invoices/workshop-orders/${order.id}/checkout`);
    const drafted = await me.post('/invoices/drafts', {
      workshopOrderId: order.id,
    });
    const invoiceId: string = (drafted.invoices ?? [drafted])[0].id;
    await me.patch(`/invoices/${invoiceId}/issue`);
    await me.get(`/sales/invoices/${invoiceId}`);
    await me.post(`/invoices/${invoiceId}/pdf`);
    await expectOk(me.call('get', `/invoices/${invoiceId}/pdf`));
    await me.get(`/invoices/${invoiceId}/deliveries`);
    const due = await me.get(`/invoices/workshop-orders/${order.id}/checkout`);
    await me.get(`/sites/${siteId}/cash-registers`);
    await me.get(`/invoices/${invoiceId}/settlement`);
    await me.post(
      `/invoices/${invoiceId}/settlement`,
      payCash(due.amountToPay),
    );
    await expectOk(me.call('post', `${orderPath}/handover`).send({}));
  });
});
