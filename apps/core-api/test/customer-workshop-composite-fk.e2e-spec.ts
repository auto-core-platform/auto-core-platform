import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('customer and workshop composite FK tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantAId: string;
  let tenantBId: string;

  const prefix = `e2e-composite-fk-${Date.now()}`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);

    const tenantA = await createTestTenant(prisma, `${prefix}-a`);
    const tenantB = await createTestTenant(prisma, `${prefix}-b`);
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('rejects default bill-to customer from another tenant', async () => {
    const tenantAPrisma = createTenantAwarePrisma(prisma, tenantAId);
    const tenantBPrisma = createTenantAwarePrisma(prisma, tenantBId);

    const customerA = await tenantAPrisma.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Bill',
        last_name: 'ToA',
        email: `${prefix}-a@example.com`,
      },
    });

    const customerB = await tenantBPrisma.customer.create({
      data: {
        tenant_id: tenantBId,
        first_name: 'Bill',
        last_name: 'ToB',
        email: `${prefix}-b@example.com`,
      },
    });

    const attempt = tenantAPrisma.customer.update({
      where: { id: customerA.id },
      data: { default_bill_to_customer_id: customerB.id },
    });

    await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects workshop order bill-to customer from another tenant', async () => {
    const tenantAPrisma = createTenantAwarePrisma(prisma, tenantAId);
    const tenantBPrisma = createTenantAwarePrisma(prisma, tenantBId);

    const siteA = await tenantAPrisma.site.findFirstOrThrow({
      where: { tenant_id: tenantAId },
    });

    const customerB = await tenantBPrisma.customer.create({
      data: {
        tenant_id: tenantBId,
        first_name: 'Order',
        last_name: 'BillB',
        email: `${prefix}-order-b@example.com`,
      },
    });

    const vehicleA = await tenantAPrisma.vehicle.create({
      data: {
        tenant_id: tenantAId,
        make: 'Test',
        model: 'Car',
        year: 2020,
        vin: `VIN${prefix}A`.padEnd(17, '0').slice(0, 17),
      },
    });

    const attempt = tenantAPrisma.workshopOrder.create({
      data: {
        tenant_id: tenantAId,
        site_id: siteA.id,
        vehicle_id: vehicleA.id,
        order_number: `${prefix}-WO-1`,
        odometer: 1,
        fuel_level: 50,
        bill_to_customer_id: customerB.id,
      },
    });

    await expect(attempt).rejects.toMatchObject({ code: 'P2003' });
  });

  it('clears default bill-to when the referenced customer is deleted', async () => {
    const tenantAPrisma = createTenantAwarePrisma(prisma, tenantAId);

    const billToCustomer = await tenantAPrisma.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Default',
        last_name: 'BillTo',
        email: `${prefix}-billto@example.com`,
      },
    });

    const payerCustomer = await tenantAPrisma.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Payer',
        last_name: 'Customer',
        email: `${prefix}-payer@example.com`,
        default_bill_to_customer_id: billToCustomer.id,
      },
    });

    await tenantAPrisma.customer.delete({ where: { id: billToCustomer.id } });

    const updated = await tenantAPrisma.customer.findFirstOrThrow({
      where: { id: payerCustomer.id, tenant_id: tenantAId },
    });

    expect(updated.tenant_id).toBe(tenantAId);
    expect(updated.default_bill_to_customer_id).toBeNull();
  });

  it('clears labor price group when the referenced group is deleted', async () => {
    const tenantAPrisma = createTenantAwarePrisma(prisma, tenantAId);

    const priceGroup = await tenantAPrisma.laborPriceGroup.create({
      data: {
        tenant_id: tenantAId,
        code: `${prefix}-LPG`,
        name: 'Standard',
        hourly_rate: 120,
      },
    });

    const customer = await tenantAPrisma.customer.create({
      data: {
        tenant_id: tenantAId,
        first_name: 'Labor',
        last_name: 'Group',
        email: `${prefix}-lpg@example.com`,
        labor_price_group_id: priceGroup.id,
      },
    });

    await tenantAPrisma.laborPriceGroup.delete({
      where: { id: priceGroup.id },
    });

    const updated = await tenantAPrisma.customer.findFirstOrThrow({
      where: { id: customer.id, tenant_id: tenantAId },
    });

    expect(updated.tenant_id).toBe(tenantAId);
    expect(updated.labor_price_group_id).toBeNull();
  });

  describe('AUT-820 batch 1: vehicle, sale, purchase and ledger relations', () => {
    type Refs = {
      customer: string;
      brand: number;
      vendor: string;
      vehicle: string;
      purchase: string;
      sale: string;
      workshopOrder: string;
    };
    let foreign: Refs;
    let ownVehicleId: string;
    let ownCustomerId: string;

    const vehicleBase = { make: 'Test', model: 'Car', year: 2020 };
    const purchaseBase = {
      seller_type: 'VENDOR' as const,
      ...vehicleBase,
      purchase_price: 1,
    };

    beforeAll(async () => {
      const dbA = createTenantAwarePrisma(prisma, tenantAId);
      const dbB = createTenantAwarePrisma(prisma, tenantBId);
      const tag = `${prefix}-b1`;
      const customer = await dbB.customer.create({
        data: {
          tenant_id: tenantBId,
          first_name: 'B1',
          last_name: 'Foreign',
          email: `${tag}-c@example.com`,
        },
      });
      const brand = await dbB.brand.create({
        data: {
          tenant_id: tenantBId,
          name: tag,
          normalized_name: tag,
          isVehicleMake: true,
        },
      });
      const vendor = await dbB.vendor.create({
        data: {
          tenant_id: tenantBId,
          name: tag,
          email: `${tag}-v@example.com`,
          account_number: tag,
        },
      });
      const vehicle = await dbB.vehicle.create({
        data: {
          tenant_id: tenantBId,
          ...vehicleBase,
          vin: `B1B${Date.now()}`.padEnd(17, '0').slice(0, 17),
        },
      });
      const purchase = await dbB.vehiclePurchase.create({
        data: {
          tenant_id: tenantBId,
          purchase_number: `${tag}-P`,
          ...purchaseBase,
        },
      });
      const sale = await dbB.vehicleSale.create({
        data: {
          tenant_id: tenantBId,
          sale_number: `${tag}-S`,
          vehicle_id: vehicle.id,
          customer_id: customer.id,
          sale_price: 1,
        },
      });
      const siteB = await dbB.site.findFirstOrThrow({
        where: { tenant_id: tenantBId },
      });
      const workshopOrder = await dbB.workshopOrder.create({
        data: {
          tenant_id: tenantBId,
          site_id: siteB.id,
          vehicle_id: vehicle.id,
          order_number: `${tag}-WO`,
          odometer: 1,
          fuel_level: 50,
        },
      });
      foreign = {
        customer: customer.id,
        brand: brand.id,
        vendor: vendor.id,
        vehicle: vehicle.id,
        purchase: purchase.id,
        sale: sale.id,
        workshopOrder: workshopOrder.id,
      };

      ownCustomerId = (
        await dbA.customer.create({
          data: {
            tenant_id: tenantAId,
            first_name: 'B1',
            last_name: 'Own',
            email: `${tag}-own@example.com`,
          },
        })
      ).id;
      ownVehicleId = (
        await dbA.vehicle.create({
          data: {
            tenant_id: tenantAId,
            ...vehicleBase,
            vin: `B1A${Date.now()}`.padEnd(17, '0').slice(0, 17),
          },
        })
      ).id;
    });

    const uniq = () => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

    const cases: Array<{
      relation: string;
      attempt: (
        db: ReturnType<typeof createTenantAwarePrisma>,
        f: Refs,
        own: { vehicle: string; customer: string },
      ) => Promise<unknown>;
    }> = [
      {
        relation: 'Vehicle.makeBrand',
        attempt: (db, f) =>
          db.vehicle.create({
            data: {
              tenant_id: tenantAId,
              ...vehicleBase,
              make_brand_id: f.brand,
            },
          }),
      },
      {
        relation: 'Vehicle.customer',
        attempt: (db, f) =>
          db.vehicle.create({
            data: {
              tenant_id: tenantAId,
              ...vehicleBase,
              customer_id: f.customer,
            },
          }),
      },
      {
        relation: 'Vehicle.reserved_for_customer',
        attempt: (db, f) =>
          db.vehicle.create({
            data: {
              tenant_id: tenantAId,
              ...vehicleBase,
              reserved_for_customer_id: f.customer,
            },
          }),
      },
      {
        relation: 'VehiclePurchase.vendor',
        attempt: (db, f) =>
          db.vehiclePurchase.create({
            data: {
              tenant_id: tenantAId,
              purchase_number: uniq(),
              ...purchaseBase,
              vendor_id: f.vendor,
            },
          }),
      },
      {
        relation: 'VehiclePurchase.customer',
        attempt: (db, f) =>
          db.vehiclePurchase.create({
            data: {
              tenant_id: tenantAId,
              purchase_number: uniq(),
              ...purchaseBase,
              customer_id: f.customer,
            },
          }),
      },
      {
        relation: 'VehiclePurchase.vehicle',
        attempt: (db, f) =>
          db.vehiclePurchase.create({
            data: {
              tenant_id: tenantAId,
              purchase_number: uniq(),
              ...purchaseBase,
              vehicle_id: f.vehicle,
            },
          }),
      },
      {
        relation: 'VehicleSale.vehicle',
        attempt: (db, f, own) =>
          db.vehicleSale.create({
            data: {
              tenant_id: tenantAId,
              sale_number: uniq(),
              vehicle_id: f.vehicle,
              customer_id: own.customer,
              sale_price: 1,
            },
          }),
      },
      {
        relation: 'VehicleSale.customer',
        attempt: (db, f, own) =>
          db.vehicleSale.create({
            data: {
              tenant_id: tenantAId,
              sale_number: uniq(),
              vehicle_id: own.vehicle,
              customer_id: f.customer,
              sale_price: 1,
            },
          }),
      },
      {
        relation: 'VehicleLedgerEntry.vehicle',
        attempt: (db, f) => ledger(db, { vehicle_id: f.vehicle }),
      },
      {
        relation: 'VehicleLedgerEntry.vehicle_purchase',
        attempt: (db, f, own) =>
          ledger(db, {
            vehicle_id: own.vehicle,
            vehicle_purchase_id: f.purchase,
          }),
      },
      {
        relation: 'VehicleLedgerEntry.vehicle_sale',
        attempt: (db, f, own) =>
          ledger(db, { vehicle_id: own.vehicle, vehicle_sale_id: f.sale }),
      },
      {
        relation: 'VehicleLedgerEntry.workshop_order',
        attempt: (db, f, own) =>
          ledger(db, {
            vehicle_id: own.vehicle,
            workshop_order_id: f.workshopOrder,
          }),
      },
    ];

    function ledger(
      db: ReturnType<typeof createTenantAwarePrisma>,
      refs: {
        vehicle_id: string;
        vehicle_purchase_id?: string;
        vehicle_sale_id?: string;
        workshop_order_id?: string;
      },
    ) {
      return db.vehicleLedgerEntry.create({
        data: {
          tenant_id: tenantAId,
          entry_type: 'PURCHASE',
          amount: 1,
          posting_date: new Date(),
          ...refs,
        },
      });
    }

    it.each(cases)(
      'rejects $relation pointing at another tenant',
      async ({ attempt }) => {
        const db = createTenantAwarePrisma(prisma, tenantAId);
        await expect(
          attempt(db, foreign, {
            vehicle: ownVehicleId,
            customer: ownCustomerId,
          }),
        ).rejects.toMatchObject({ code: 'P2003' });
      },
    );

    it('keeps tenant_id when the referenced customer is deleted (SET NULL on the id column only)', async () => {
      const db = createTenantAwarePrisma(prisma, tenantAId);
      const customer = await db.customer.create({
        data: {
          tenant_id: tenantAId,
          first_name: 'B1',
          last_name: 'Del',
          email: `${prefix}-b1-del@example.com`,
        },
      });
      const vehicle = await db.vehicle.create({
        data: {
          tenant_id: tenantAId,
          ...vehicleBase,
          customer_id: customer.id,
        },
      });

      await db.customer.delete({ where: { id: customer.id } });

      const after = await db.vehicle.findFirstOrThrow({
        where: { id: vehicle.id, tenant_id: tenantAId },
      });
      expect(after.tenant_id).toBe(tenantAId);
      expect(after.customer_id).toBeNull();
    });
  });
});
