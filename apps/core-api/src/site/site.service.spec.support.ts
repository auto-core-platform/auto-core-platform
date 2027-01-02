import { vi, type Mock } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteService } from './site.service.js';

export const TENANT_ID = '00000000-0000-0000-0000-000000000001';

export const adminUser = {
  userId: 'fb-admin',
  email: 'admin@example.com',
  tenantId: TENANT_ID,
  role: 'ADMIN',
};

export function createPrismaMock() {
  const mock = {
    legalEntity: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      delete: vi.fn(),
      findMany: vi.fn(),
    },
    site: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      delete: vi.fn(),
    },
    siteMembership: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    tenant: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    tenantMember: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    storageLocation: {
      create: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    workshopOpeningHour: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    workshopHoliday: {
      deleteMany: vi.fn(),
    },
    vehicle: {
      count: vi.fn(),
    },
    inventoryStock: {
      count: vi.fn(),
    },
    workshopOrder: { count: vi.fn().mockResolvedValue(0) },
    salesOrder: { count: vi.fn().mockResolvedValue(0) },
    purchaseOrder: { count: vi.fn().mockResolvedValue(0) },
    vehiclePurchase: { count: vi.fn().mockResolvedValue(0) },
    vehicleSale: { count: vi.fn().mockResolvedValue(0) },
    vehicleOrder: { count: vi.fn().mockResolvedValue(0) },
    stockTransfer: {
      count: vi.fn(),
    },
    fiscalRegister: {
      upsert: vi.fn(),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  mock.$transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
    callback(mock),
  );
  return mock;
}

export type SiteServiceTestHarness = {
  prisma: ReturnType<typeof createPrismaMock>;
  tenantContext: {
    getTenantId: Mock;
    getAuthenticatedUser: Mock;
  };
  dashboardRealtime: {
    emitSiteContextUpdated: Mock;
    emitSiteAccessScopeUpdated: Mock;
  };
};

export function createSiteServiceTestHarness(): SiteServiceTestHarness {
  return {
    prisma: createPrismaMock(),
    tenantContext: {
      getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: vi.fn().mockReturnValue(adminUser),
    },
    dashboardRealtime: {
      emitSiteContextUpdated: vi.fn(),
      emitSiteAccessScopeUpdated: vi.fn(),
    },
  };
}

export async function compileSiteServiceModule(
  harness: SiteServiceTestHarness,
): Promise<{ module: TestingModule; service: SiteService }> {
  const module = await Test.createTestingModule({
    providers: siteServiceTestProviders(harness),
  }).compile();
  return { module, service: module.get(SiteService) };
}

export const siteServiceTestProviders = (
  harness: SiteServiceTestHarness,
) => [
  SiteService,
  { provide: PrismaService, useValue: harness.prisma },
  { provide: TenantContextService, useValue: harness.tenantContext },
  { provide: DashboardRealtimeService, useValue: harness.dashboardRealtime },
];
