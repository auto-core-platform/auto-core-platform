import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createRoleBearer } from './helpers/role-session.js';
import { teardownVehicleSaleSuite } from './helpers/vehicle-sale-teardown.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';

const vin = (tag: number) => `WVWCANCEL${String(tag).padStart(8, '0')}`;

describe('Vehicle sale draft cancel (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  let otherAdmin: string;
  let vendorId: string;
  let buyerId: string;
  let otherBuyerId: string;
  let vinCounter = 0;

  async function createCustomer(lastName: string) {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Demo',
        last_name: lastName,
        email: `${lastName.toLowerCase()}-sale-cancel@test.invalid`,
        type: 'PRIVATE',
        address_street: 'Musterweg 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    return customer.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    installFakeInvoiceArchiveStorage(app);
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    tenant = await createTestTenant(basePrisma, 'vehicle-sale-cancel');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    admin = `Bearer ${createTestAuthToken(authService, tenant)}`;

    const other = await createTestTenant(basePrisma, 'vehicle-sale-cancel-b');
    otherTenantId = other.tenantId;
    otherAdmin = `Bearer ${createTestAuthToken(authService, other)}`;

    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Demo Vehicle Vendor',
          email: 'vendor-sale-cancel@test.invalid',
          account_number: 'VC-SALE-CANCEL',
        },
      })
    ).id;
    buyerId = await createCustomer('Buyer');
    otherBuyerId = await createCustomer('Other');
    await seedReadySellerAndAccountingProfile(prisma, tenantId, {
      includeVehicleMargin: true,
    });
  });

  afterAll(() =>
    teardownVehicleSaleSuite(app, basePrisma, tenantId, otherTenantId),
  );

  const http = () => request(app.getHttpServer());

  async function stockVehicle() {
    const created = await http()
      .post('/api/vehicle-purchases')
      .set('Authorization', admin)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin(++vinCounter),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 8000,
      })
      .expect(201);
    const received = await http()
      .post(`/api/vehicle-purchases/${created.body.id}/receive`)
      .set('Authorization', admin)
      .expect(201);
    return received.body.vehicle_id as string;
  }

  async function reserve(vehicleId: string, customerId: string) {
    await http()
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', admin)
      .send({
        reserved_for_customer_id: customerId,
        reservation_deposit: 1000,
        reservation_deposit_method: 'BANK_TRANSFER',
      })
      .expect(200);
  }

  const sellTo = (vehicleId: string, customerId: string, extra: object = {}) =>
    http()
      .post('/api/vehicle-sales')
      .set('Authorization', admin)
      .send({
        vehicle_id: vehicleId,
        customer_id: customerId,
        sale_price: 12000,
        ...extra,
      });

  async function draftSale(vehicleId: string, customerId = buyerId) {
    const res = await sellTo(vehicleId, customerId).expect(201);
    return res.body.id as string;
  }

  const cancel = (
    saleId: string,
    bearer = admin,
    body: object = {
      reason: 'Customer changed their mind',
    },
  ) =>
    http()
      .post(`/api/vehicle-sales/${saleId}/cancel`)
      .set('Authorization', bearer)
      .send(body);

  const vehicleRow = (id: string) =>
    prisma.vehicle.findFirstOrThrow({ where: { id } });

  it('cancels a draft with trade-in and reservation: trade-in gone, car free for somebody else', async () => {
    const vehicleId = await stockVehicle();
    await reserve(vehicleId, buyerId);
    const saleId = await draftSale(vehicleId);
    await http()
      .put(`/api/vehicle-sales/${saleId}/trade-in`)
      .set('Authorization', admin)
      .send({
        vin: vin(999),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        allowance: 3000,
      })
      .expect(200);
    const tradeInId = (
      await prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } })
    ).trade_in_purchase_id!;

    // A held deposit needs a decision; without one nothing changes.
    const undecided = await cancel(saleId).expect(422);
    expect(undecided.body.code).toBe('RESERVATION_DEPOSIT_RESOLUTION_REQUIRED');
    await expect(
      prisma.vehicleSale.findFirstOrThrow({ where: { id: saleId } }),
    ).resolves.toMatchObject({
      status: 'DRAFT',
      trade_in_purchase_id: tradeInId,
    });

    // AUT-4688: paying back needs the way the money goes.
    const noWay = await cancel(saleId, admin, {
      reason: 'Customer changed their mind',
      reservation_deposit_resolution: 'PAID_BACK',
    }).expect(422);
    expect(noWay.body.code).toBe('RESERVATION_DEPOSIT_PAYBACK_METHOD_REQUIRED');

    const res = await cancel(saleId, admin, {
      reason: 'Customer changed their mind',
      reservation_deposit_resolution: 'PAID_BACK',
      reservation_deposit_payback_method: 'BANK_TRANSFER',
    }).expect(201);

    expect(res.body).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'Customer changed their mind',
      trade_in_purchase_id: null,
    });
    expect(res.body.cancelled_at).toEqual(expect.any(String));
    await expect(
      prisma.vehiclePurchase.findFirst({ where: { id: tradeInId } }),
    ).resolves.toBeNull();
    await expect(vehicleRow(vehicleId)).resolves.toMatchObject({
      stock_status: 'IN_STOCK',
      reserved_for_customer_id: null,
      reservation_deposit: null,
    });
    const journal = await prisma.auditLog.findMany({
      where: { entity_type: 'VehicleReservation', entity_id: vehicleId },
      orderBy: { occurred_at: 'desc' },
    });
    expect(journal[0].before).toMatchObject({ deposit: '1000.00' });
    expect(journal[0].diff).toMatchObject({
      event: 'RESERVATION_RELEASED',
      deposit_resolution: 'PAID_BACK',
    });
    await expect(
      prisma.vehicleDeposit.findFirstOrThrow({
        where: { vehicle_id: vehicleId },
      }),
    ).resolves.toMatchObject({ status: 'PAID_BACK' });

    await sellTo(vehicleId, otherBuyerId).expect(201);
  });

  it('leaves a reservation for somebody else untouched', async () => {
    const vehicleId = await stockVehicle();
    const saleId = await draftSale(vehicleId);
    await reserve(vehicleId, otherBuyerId);

    await cancel(saleId).expect(201);

    await expect(
      prisma.vehicleDeposit.findFirstOrThrow({
        where: { vehicle_id: vehicleId },
      }),
    ).resolves.toMatchObject({ status: 'HELD' });
    await expect(vehicleRow(vehicleId)).resolves.toMatchObject({
      stock_status: 'RESERVED',
      reserved_for_customer_id: otherBuyerId,
    });
  });

  it('keeps an open internal order on the car', async () => {
    const vehicleId = await stockVehicle();
    const saleId = await draftSale(vehicleId);
    const site = await prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site.site_id,
        order_number: 'WO-SALE-CANCEL-1',
        customer_id: buyerId,
        vehicle_id: vehicleId,
        purpose: 'STOCK_PREP',
        status: 'IN_PROGRESS',
      },
    });

    await cancel(saleId).expect(201);

    await expect(
      prisma.workshopOrder.findFirstOrThrow({ where: { id: order.id } }),
    ).resolves.toMatchObject({ status: 'IN_PROGRESS', vehicle_id: vehicleId });
  });

  it('refuses an invoiced sale and a second cancel', async () => {
    const invoiced = await draftSale(await stockVehicle());
    await http()
      .post(`/api/vehicle-sales/${invoiced}/finalize`)
      .set('Authorization', admin)
      .expect(201);
    const refused = await cancel(invoiced).expect(409);
    expect(refused.body.code).toBe('VEHICLE_SALE_NOT_DRAFT');
    await expect(
      prisma.vehicleSale.findFirstOrThrow({ where: { id: invoiced } }),
    ).resolves.toMatchObject({ status: 'INVOICED', cancel_reason: null });

    const cancelled = await draftSale(await stockVehicle());
    await cancel(cancelled).expect(201);
    const again = await cancel(cancelled).expect(409);
    expect(again.body.code).toBe('VEHICLE_SALE_NOT_DRAFT');
  });

  it('needs a reason', async () => {
    const saleId = await draftSale(await stockVehicle());

    await cancel(saleId, admin, {}).expect(400);
    await cancel(saleId, admin, { reason: '   ' }).expect(400);
  });

  it('is allowed for owner and sales, refused for accounting and technicians, hidden from another tenant', async () => {
    const saleId = await draftSale(await stockVehicle());
    const { site_id: siteId } = await prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    const bearer = async (role: 'ACCOUNTING' | 'TECH' | 'SALES' | 'OWNER') =>
      `Bearer ${await createRoleBearer(app, basePrisma, tenant, siteId!, role)}`;

    await cancel(saleId, await bearer('ACCOUNTING')).expect(403);
    await cancel(saleId, await bearer('TECH')).expect(403);
    await cancel(saleId, otherAdmin).expect(404);
    await cancel(saleId, await bearer('SALES')).expect(201);
    await cancel(
      await draftSale(await stockVehicle()),
      await bearer('OWNER'),
    ).expect(201);
  });

  const draftsInList = async (bearer = admin) => {
    const res = await http()
      .get('/api/vehicle-stock?stock_status=SALE_DRAFT&limit=100')
      .set('Authorization', bearer)
      .expect(200);
    return res.body.data as Array<{ id: string; open_sale?: object }>;
  };

  const saleRow = (id: string) =>
    prisma.vehicleSale.findFirstOrThrow({ where: { id } });

  it('refuses a second draft for the car unless it is asked for', async () => {
    const vehicleId = await stockVehicle();
    const first = await sellTo(vehicleId, buyerId).expect(201);

    const refused = await sellTo(vehicleId, otherBuyerId).expect(409);
    expect(refused.body).toMatchObject({
      code: 'VEHICLE_SALE_DRAFT_EXISTS',
      saleNumber: first.body.sale_number,
      customerName: 'Demo Buyer',
    });

    await sellTo(vehicleId, otherBuyerId, {
      allow_additional_draft: true,
    }).expect(201);
  });

  it('lets only one of two simultaneous saves create the draft', async () => {
    const vehicleId = await stockVehicle();
    const results = await Promise.all([
      sellTo(vehicleId, buyerId),
      sellTo(vehicleId, otherBuyerId),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it('shows the open draft in the list filter and on the vehicle, only to its tenant', async () => {
    const vehicleId = await stockVehicle();
    const withoutDraft = await stockVehicle();
    const sale = await sellTo(vehicleId, buyerId).expect(201);

    const rows = await draftsInList();
    expect(rows.map((row) => row.id)).not.toContain(withoutDraft);
    expect(rows.find((row) => row.id === vehicleId)?.open_sale).toEqual({
      id: sale.body.id,
      sale_number: sale.body.sale_number,
      customer_name: 'Demo Buyer',
    });
    const detail = await http()
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', admin)
      .expect(200);
    expect(detail.body.sales[0]).toMatchObject({
      status: 'DRAFT',
      customer: { first_name: 'Demo', last_name: 'Buyer' },
    });

    await expect(draftsInList(otherAdmin)).resolves.toEqual([]);
  });

  /** Two drafts of one car: the first is ready to be invoiced, the other one has a trade-in. */
  async function soldAndOtherWithTradeIn(vinNumber: number) {
    const vehicleId = await stockVehicle();
    const sold = await sellTo(vehicleId, buyerId, {
      contract_concluded_at: new Date().toISOString().slice(0, 10),
    }).expect(201);
    const other = await sellTo(vehicleId, otherBuyerId, {
      allow_additional_draft: true,
    }).expect(201);
    await http()
      .put(`/api/vehicle-sales/${other.body.id}/trade-in`)
      .set('Authorization', admin)
      .send({
        vin: vin(vinNumber),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        allowance: 3000,
      })
      .expect(200);
    const tradeInId = (await saleRow(other.body.id)).trade_in_purchase_id!;
    return { sold, other, tradeInId };
  }

  it('closes the other drafts and removes their trade-in once the car is sold', async () => {
    const { sold, other, tradeInId } = await soldAndOtherWithTradeIn(998);

    await http()
      .post(`/api/vehicle-sales/${sold.body.id}/finalize`)
      .set('Authorization', admin)
      .expect(201);

    await expect(saleRow(other.body.id)).resolves.toMatchObject({
      status: 'CANCELLED',
      cancel_reason: `VEHICLE_SOLD:${sold.body.sale_number}`,
      trade_in_purchase_id: null,
    });
    await expect(
      prisma.vehiclePurchase.findFirst({ where: { id: tradeInId } }),
    ).resolves.toBeNull();
  });

  it('invoices the car although another draft holds a received trade-in, which stays', async () => {
    const { sold, other, tradeInId } = await soldAndOtherWithTradeIn(997);
    await http()
      .post(`/api/vehicle-purchases/${tradeInId}/receive`)
      .set('Authorization', admin)
      .expect(201);
    const purchaseBefore = await prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: tradeInId },
      include: { vehicle: true },
    });

    await http()
      .post(`/api/vehicle-sales/${sold.body.id}/finalize`)
      .set('Authorization', admin)
      .expect(201);

    await expect(
      prisma.vehiclePurchase.findFirstOrThrow({
        where: { id: tradeInId },
        include: { vehicle: true },
      }),
    ).resolves.toEqual(purchaseBefore);
    await expect(saleRow(other.body.id)).resolves.toMatchObject({
      status: 'DRAFT',
      trade_in_purchase_id: tradeInId,
    });
  });
});
