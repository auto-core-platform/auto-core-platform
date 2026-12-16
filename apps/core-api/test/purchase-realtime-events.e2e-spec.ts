import { INestApplication } from '@nestjs/common';
import { LocationType } from '@prisma/client';
import request from 'supertest';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Purchase realtime events: one event per mutation (AUT-2508 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let emit: jest.SpyInstance;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-purchase');
    emit = jest.spyOn(app.get(DashboardRealtimeService), 'emitEntityUpdated');
  });

  afterAll(async () => {
    emit?.mockRestore();
    if (tenant) {
      await tenant.prisma.vendorArticle.deleteMany({});
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  function vendorEvents(action: string, entityId: string) {
    return emit.mock.calls.filter(
      ([, input]) =>
        input.type === 'VENDOR' &&
        input.action === action &&
        input.entityId === entityId,
    );
  }

  it('WHEN a vendor is created, changed and deleted THEN each mutation emits exactly one VENDOR event with its id', async () => {
    const vendor = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vendor.create({
        data: { tenant_id: tenant.tenantId, name: 'Realtime Supplier' },
      }),
    );
    expect(vendorEvents('CREATED', vendor.id)).toHaveLength(1);

    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vendor.update({
        where: { id: vendor.id },
        data: { name: 'Realtime Supplier Renamed' },
      }),
    );
    expect(vendorEvents('UPDATED', vendor.id)).toHaveLength(1);

    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vendor.delete({ where: { id: vendor.id } }),
    );
    expect(vendorEvents('DELETED', vendor.id)).toHaveLength(1);
  });

  it('WHEN a vendor event is emitted THEN it carries only ids and no vendor data', async () => {
    const vendor = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vendor.create({
        data: { tenant_id: tenant.tenantId, name: 'Realtime Payload Supplier' },
      }),
    );

    const [[, input]] = vendorEvents('CREATED', vendor.id);
    expect(Object.keys(input).sort()).toEqual(['action', 'entityId', 'type']);
  });

  it('WHEN two goods receipts book one purchase order THEN each receipt emits one PURCHASE_ORDER event with siteId and updatedAt rises', async () => {
    const site = await tenant.prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true },
    });
    const bin = await tenant.prisma.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: site.id,
        code: `BIN-RT-${Date.now()}`,
        name: 'Realtime bin',
        type: LocationType.bin,
      },
    });
    const vendor = await tenant.prisma.vendor.create({
      data: { tenant_id: tenant.tenantId, name: 'Receipt Supplier' },
    });
    const item = await tenant.prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `SKU-RT-${Date.now()}`,
        name: 'Receipt part',
        retail_price: 100,
      },
    });
    const created = await request(app.getHttpServer())
      .post('/api/purchase-orders')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({
        vendorId: vendor.id,
        items: [{ catalogItemId: item.id, quantity: 4, unitCost: 10 }],
      })
      .expect(201);
    const orderId = created.body.id as string;
    const poItemId = created.body.items[0].id as string;

    const receive = async (quantity: number) => {
      emit.mockClear();
      await request(app.getHttpServer())
        .post(`/api/purchase-orders/${orderId}/receive`)
        .set('Authorization', `Bearer ${tenant.authToken}`)
        .send({ items: [{ itemId: poItemId, quantity, locationId: bin.id }] })
        .expect(201);
      const order = await tenant.prisma.purchaseOrder.findFirstOrThrow({
        where: { id: orderId },
        select: { updatedAt: true },
      });
      return {
        events: emit.mock.calls
          .map(([, input]) => input)
          .filter(
            (input) =>
              input.type === 'PURCHASE_ORDER' && input.entityId === orderId,
          ),
        updatedAt: order.updatedAt,
      };
    };

    const first = await receive(1);
    const second = await receive(1);
    const third = await receive(2);

    for (const receipt of [first, second, third]) {
      expect(receipt.events).toHaveLength(1);
      expect(receipt.events[0]).toMatchObject({
        action: 'UPDATED',
        entityId: orderId,
        siteId: site.id,
      });
    }
    expect(second.updatedAt.getTime()).toBeGreaterThan(
      first.updatedAt.getTime(),
    );
    expect(third.updatedAt.getTime()).toBeGreaterThan(
      second.updatedAt.getTime(),
    );
  });
});
