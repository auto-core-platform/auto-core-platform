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

describe('AUT-820 batch 1 vehicle composite FK tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantAId: string;
  let tenantBId: string;

  const prefix = `e2e-aut820-b1-${Date.now()}`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get<PrismaService>(PrismaService);
    tenantAId = (await createTestTenant(prisma, `${prefix}-a`)).tenantId;
    tenantBId = (await createTestTenant(prisma, `${prefix}-b`)).tenantId;
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  const dbA = () => createTenantAwarePrisma(prisma, tenantAId);
  const dbB = () => createTenantAwarePrisma(prisma, tenantBId);

  async function customer(tenantId: string, label: string) {
    const db = tenantId === tenantAId ? dbA() : dbB();
    return db.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: label,
        last_name: 'Fk',
        email: `${prefix}-${label}@example.com`,
      },
    });
  }

  async function vehicle(tenantId: string, label: string, extra = {}) {
    const db = tenantId === tenantAId ? dbA() : dbB();
    return db.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Test',
        model: 'Car',
        year: 2020,
        vin: `V${label}${prefix}`
          .replace(/[^A-Za-z0-9]/g, '')
          .padEnd(17, '0')
          .slice(0, 17),
        ...extra,
      },
    });
  }

  it('rejects vehicle customer, reservation customer and make brand from another tenant', async () => {
    const customerB = await customer(tenantBId, 'vcust');
    const brandB = await dbB().brand.create({
      data: {
        tenant_id: tenantBId,
        name: `${prefix}-brand`,
        normalized_name: `${prefix}-brand`,
        isVehicleMake: true,
      },
    });

    await expect(
      vehicle(tenantAId, 'a1', { customer_id: customerB.id }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      vehicle(tenantAId, 'a2', { reserved_for_customer_id: customerB.id }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      vehicle(tenantAId, 'a3', { make_brand_id: brandB.id }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects vehicle sale vehicle and customer from another tenant', async () => {
    const customerA = await customer(tenantAId, 'sale-a');
    const customerB = await customer(tenantBId, 'sale-b');
    const vehicleA = await vehicle(tenantAId, 'sa');
    const vehicleB = await vehicle(tenantBId, 'sb');

    await expect(
      dbA().vehicleSale.create({
        data: {
          tenant_id: tenantAId,
          sale_number: `${prefix}-S1`,
          vehicle_id: vehicleB.id,
          customer_id: customerA.id,
          sale_price: 1,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      dbA().vehicleSale.create({
        data: {
          tenant_id: tenantAId,
          sale_number: `${prefix}-S2`,
          vehicle_id: vehicleA.id,
          customer_id: customerB.id,
          sale_price: 1,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects vehicle purchase vendor, customer and vehicle from another tenant', async () => {
    const vendorB = await dbB().vendor.create({
      data: {
        tenant_id: tenantBId,
        name: `${prefix}-vendor`,
        email: `${prefix}-vendor@example.com`,
        account_number: `${prefix}-acc`,
      },
    });
    const customerB = await customer(tenantBId, 'pur-b');
    const vehicleB = await vehicle(tenantBId, 'pb');
    const base = {
      tenant_id: tenantAId,
      seller_type: 'VENDOR' as const,
      make: 'Test',
      model: 'Car',
      year: 2020,
      purchase_price: 1,
    };

    await expect(
      dbA().vehiclePurchase.create({
        data: {
          ...base,
          purchase_number: `${prefix}-P1`,
          vendor_id: vendorB.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      dbA().vehiclePurchase.create({
        data: {
          ...base,
          purchase_number: `${prefix}-P2`,
          customer_id: customerB.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      dbA().vehiclePurchase.create({
        data: {
          ...base,
          purchase_number: `${prefix}-P3`,
          vehicle_id: vehicleB.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects vehicle ledger entry vehicle from another tenant', async () => {
    const vehicleB = await vehicle(tenantBId, 'lb');
    await expect(
      dbA().vehicleLedgerEntry.create({
        data: {
          tenant_id: tenantAId,
          vehicle_id: vehicleB.id,
          entry_type: 'PURCHASE',
          amount: 1,
          posting_date: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('keeps tenant_id when the referenced customer is deleted (SET NULL on the id column only)', async () => {
    const customerA = await customer(tenantAId, 'del');
    const vehicleA = await vehicle(tenantAId, 'del', {
      customer_id: customerA.id,
    });

    await dbA().customer.delete({ where: { id: customerA.id } });

    const after = await dbA().vehicle.findFirstOrThrow({
      where: { id: vehicleA.id, tenant_id: tenantAId },
    });
    expect(after.tenant_id).toBe(tenantAId);
    expect(after.customer_id).toBeNull();
  });
});
