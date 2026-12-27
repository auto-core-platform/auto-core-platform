import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
} from './tenant-test-utils.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  fiscalLockDate,
  vin,
} from './helpers/vehicle-stock-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

describe('Vehicle stock trading (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let vendorId: string;
  let sellerCustomerId: string;
  let buyerId: string;
  let createAndReceive: VehicleStockSuite['createAndReceive'];

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
      authToken,
      vendorId,
      sellerCustomerId,
      buyerId,
      createAndReceive,
    } = await createVehicleStockSuite());
  });

  afterAll(async () => {
    await disposeVehicleStockSuite({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
    });
  });

  it('receives a vendor purchase into USED IN_STOCK with a PURCHASE ledger row', async () => {
    const stockVin = vin('VENDOR01');
    const { received } = await createAndReceive({
      vin: stockVin,
      sellerType: 'VENDOR',
    });

    expect(received.status).toBe('RECEIVED');
    expect(received.vehicle_id).toBeTruthy();

    const vehicle = await prisma.vehicle.findFirst({
      where: { id: received.vehicle_id },
    });
    expect(vehicle?.inventory_role).toBe('USED');
    expect(vehicle?.stock_status).toBe('IN_STOCK');
    expect(vehicle?.tax_scheme).toBe('MARGIN');

    const ledger = await prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_id: received.vehicle_id },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].entry_type).toBe('PURCHASE');
    expect(Number(ledger[0].amount)).toBe(10000);
  });

  it('receives a private customer purchase', async () => {
    const { received } = await createAndReceive({
      vin: vin('PRIVATE01'),
      sellerType: 'CUSTOMER',
    });
    expect(received.status).toBe('RECEIVED');
    const purchase = await prisma.vehiclePurchase.findFirst({
      where: { id: received.id },
    });
    expect(purchase?.seller_type).toBe('CUSTOMER');
    expect(purchase?.customer_id).toBe(sellerCustomerId);
  });

  it('reuses an existing CUSTOMER vehicle with the same VIN', async () => {
    const reusedVin = vin('REUSE01');
    const existing = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: sellerCustomerId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        vin: reusedVin,
        inventory_role: 'CUSTOMER',
      },
    });

    const { received } = await createAndReceive({
      vin: reusedVin,
      sellerType: 'CUSTOMER',
    });
    expect(received.vehicle_id).toBe(existing.id);

    const count = await prisma.vehicle.count({ where: { vin: reusedVin } });
    expect(count).toBe(1);
  });

  it('does not overwrite year of a known vehicle without the confirmation flag', async () => {
    const knownVin = vin('OVRWR01');
    const existing = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: buyerId,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        vin: knownVin,
        inventory_role: 'CUSTOMER',
      },
    });
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: knownVin,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2026,
        purchase_price: 9000,
      })
      .expect(201);
    const receiveUrl = `/api/vehicle-purchases/${createRes.body.id}/receive`;

    const refused = await request(app.getHttpServer())
      .post(receiveUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_STOCK_DATA_DIFFERS');
    expect(refused.body).toMatchObject({
      currentYear: '2018',
      newYear: '2026',
    });
    expect(
      (await prisma.vehicle.findFirstOrThrow({ where: { id: existing.id } }))
        .year,
    ).toBe(2018);

    await request(app.getHttpServer())
      .post(receiveUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ confirm_stock_data_overwrite: true })
      .expect(201);
    expect(
      (await prisma.vehicle.findFirstOrThrow({ where: { id: existing.id } }))
        .year,
    ).toBe(2026);
  });

  it('AUT-3577: asks before taking a car over from someone other than its owner', async () => {
    const knownVin = vin('F0REIGN01');
    const existing = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: buyerId,
        make: 'Audi',
        model: 'A4 Avant',
        year: 2018,
        vin: knownVin,
        plate: 'W 7741 UA',
        mileage: 80000,
        color: 'Blau',
        inventory_role: 'CUSTOMER',
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        customer_id: buyerId,
        vehicle_id: existing.id,
        order_number: 'WO-3577-OPEN',
        status: 'INTAKE',
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        customer_id: buyerId,
        vehicle_id: existing.id,
        order_number: 'WO-3577-DONE',
        status: 'INVOICED',
      },
    });
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'CUSTOMER',
        customer_id: sellerCustomerId,
        vin: knownVin,
        make: 'Audi',
        model: 'A4 Avant',
        year: 2018,
        mileage: 5,
        purchase_price: 9000,
      })
      .expect(201);
    const receive = (body: Record<string, boolean> = {}) =>
      request(app.getHttpServer())
        .post(`/api/vehicle-purchases/${createRes.body.id}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);

    const refused = await receive().expect(409);
    expect(refused.body).toMatchObject({
      code: 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS',
      currentOwner: 'Buyer Person',
      sellerName: 'Private Seller',
      currentPlate: 'W 7741 UA',
      currentMileage: '80000',
      newMileage: '5',
    });
    expect(JSON.parse(refused.body.openOrders)).toEqual([
      { id: order.id, number: 'WO-3577-OPEN' },
    ]);
    expect(
      await prisma.vehicle.findFirstOrThrow({ where: { id: existing.id } }),
    ).toMatchObject({ customer_id: buyerId, mileage: 80000 });

    await receive({ confirm_stock_data_overwrite: true }).expect(201);
    // Empty purchase fields keep the stored values.
    expect(
      await prisma.vehicle.findFirstOrThrow({ where: { id: existing.id } }),
    ).toMatchObject({
      customer_id: null,
      plate: 'W 7741 UA',
      color: 'Blau',
      mileage: 5,
    });
  });

  it.each(['TECH', 'ACCOUNTING'] as TenantMemberRole[])(
    'refuses the overwrite confirmation for role %s with 403 and leaves the vehicle unchanged',
    async (role) => {
      const knownVin = vin(`DENY${role}`);
      const existing = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: buyerId,
          make: 'Volkswagen',
          model: 'Golf',
          year: 2018,
          vin: knownVin,
          inventory_role: 'CUSTOMER',
        },
      });
      const createRes = await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          seller_type: 'VENDOR',
          vendor_id: vendorId,
          tax_basis: 'DEALER_MARGIN',
          vin: knownVin,
          make: 'Volkswagen',
          model: 'Golf',
          year: 2026,
          purchase_price: 9000,
        })
        .expect(201);
      const bearer = await createMemberBearer(
        basePrisma,
        app.get(AuthService),
        {
          tenantId,
          firebaseUid: 'unused',
          email: 'unused@example.com',
          role: TenantMemberRole.OWNER,
        },
        role,
      );
      // A member with an active site, so the role permission alone decides the response.
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
        select: { id: true },
      });
      const member = await prisma.user.findFirstOrThrow({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
        select: { id: true },
      });
      await prisma.user.update({
        where: { id: member.id },
        data: { active_site_id: site.id },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: member.id,
          site_id: site.id,
          is_active: true,
        },
      });

      await request(app.getHttpServer())
        .post(`/api/vehicle-purchases/${createRes.body.id}/receive`)
        .set('Authorization', bearer)
        .send({ confirm_stock_data_overwrite: true })
        .expect(403);
      expect(
        (await prisma.vehicle.findFirstOrThrow({ where: { id: existing.id } }))
          .year,
      ).toBe(2018);
    },
  );

  it('rejects a draft for a VIN that is already IN_STOCK, also in lower case', async () => {
    const stockVin = vin('DOUBLE01');
    const { received } = await createAndReceive({
      vin: stockVin,
      sellerType: 'VENDOR',
    });

    for (const sentVin of [stockVin, stockVin.toLowerCase()]) {
      const refused = await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          seller_type: 'VENDOR',
          vendor_id: vendorId,
          tax_basis: 'DEALER_MARGIN',
          vin: sentVin,
          make: 'Volkswagen',
          model: 'Golf',
          year: 2018,
          purchase_price: 9000,
        })
        .expect(409);
      expect(refused.body.code).toBe('VEHICLE_PURCHASE_VIN_IN_STOCK');
      expect(refused.body.vehicleId).toBe(received.vehicle_id);
    }

    const check = await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/vin-check?vin=${stockVin.toLowerCase()}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(check.body).toEqual({
      inStock: true,
      vehicleId: received.vehicle_id,
      knownVehicleId: received.vehicle_id,
    });
  });

  it('rejects receiving a draft whose VIN went IN_STOCK meanwhile with the VIN-in-stock code', async () => {
    const stockVin = vin('DOUBLE02');
    const draftRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: stockVin,
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 9000,
      })
      .expect(201);
    const { received } = await createAndReceive({
      vin: stockVin,
      sellerType: 'VENDOR',
    });

    const refused = await request(app.getHttpServer())
      .post(`/api/vehicle-purchases/${draftRes.body.id}/receive`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_VIN_IN_STOCK');
    expect(refused.body.vehicleId).toBe(received.vehicle_id);
  });

  it('capitalizes STOCK_PREP workshop cost without invoicing', async () => {
    const { received } = await createAndReceive({
      vin: vin('PREP01'),
      sellerType: 'VENDOR',
    });
    const vehicleId = received.vehicle_id as string;

    const orderRes = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicleId,
        purpose: 'STOCK_PREP',
        odometer: 80000,
      })
      .expect(201);
    const storedOrder = await prisma.workshopOrder.findFirst({
      where: { id: orderRes.body.id },
    });
    expect(storedOrder?.fuel_level).toBeNull();

    const vehicleInPrep = await prisma.vehicle.findFirst({
      where: { id: vehicleId },
    });
    expect(vehicleInPrep?.stock_status).toBe('IN_PREP');

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderRes.body.id}/create-invoice`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: vehicleId,
        customer_id: buyerId,
        sale_price: 12000,
      })
      .expect(409);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderRes.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'TÜV and polish' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}/line-items`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [],
      })
      .expect(200);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'DONE' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderRes.body.id}/tasks/${taskRes.body.id}/line-items`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 1,
        items: [],
      })
      .expect(400);

    const restored = await prisma.vehicle.findFirst({
      where: { id: vehicleId },
    });
    expect(restored?.stock_status).toBe('IN_STOCK');

    const costs = await prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_id: vehicleId, entry_type: 'WORKSHOP_COST' },
    });
    expect(costs).toHaveLength(0);

    const invoices = await prisma.invoice.count({
      where: { vehicle_id: vehicleId },
    });
    expect(invoices).toBe(0);
  });

  it('rejects receive when the posting date is fiscally locked', async () => {
    await request(app.getHttpServer())
      .get('/api/finance/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    // The API only accepts past lock dates (AUT-1639); seed the future lock directly.
    await seedTenantLockDate(prisma, tenantId, new Date(fiscalLockDate));

    try {
      const createRes = await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          seller_type: 'VENDOR',
          vendor_id: vendorId,
          tax_basis: 'DEALER_MARGIN',
          vin: vin('LOCK01'),
          make: 'Volkswagen',
          model: 'Golf',
          year: 2018,
          purchase_price: 10000,
        })
        .expect(201);

      const lockedResponse = await request(app.getHttpServer())
        .post(`/api/vehicle-purchases/${createRes.body.id}/receive`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);

      expect(lockedResponse.body.code).toBe('FISCAL_PERIOD_LOCKED');
    } finally {
      await seedTenantLockDate(prisma, tenantId, null);
    }
  });

  it('rejects a cross-tenant vendor on purchase create', async () => {
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    const foreignVendor = await otherPrisma.vendor.create({
      data: {
        tenant_id: otherTenantId,
        name: 'Other Tenant Cars',
        email: 'other-vendor@cars.test',
        account_number: 'VC-OTHER',
      },
    });

    await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: foreignVendor.id,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('XTV01'),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        purchase_price: 10000,
      })
      .expect(404);
  });
});
