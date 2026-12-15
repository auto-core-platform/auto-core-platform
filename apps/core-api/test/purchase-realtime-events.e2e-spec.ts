import { INestApplication } from '@nestjs/common';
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
});
