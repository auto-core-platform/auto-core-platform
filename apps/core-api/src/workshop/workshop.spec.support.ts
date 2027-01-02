import { vi } from 'vitest';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvoicesService } from '../invoices/invoices.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { SiteContextService as AuthorizedSiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import { WorkshopPositionPlanService } from './workshop-position-plan.service.js';

export const mockPrisma = {
  brand: { findFirst: vi.fn() },
  vehicleMakeAlias: { findFirst: vi.fn() },
  notificationOutbox: { createMany: vi.fn() },
  vehicleNotice: {
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  auditLog: { create: vi.fn(), findFirst: vi.fn() },
  workshopEstimate: { findFirst: vi.fn(), findMany: vi.fn() },
  workshopSafetyDefect: { findMany: vi.fn(), updateMany: vi.fn() },
  laborEntry: { findMany: vi.fn() },
  externalIdMapping: { findMany: vi.fn() },
  financeSettings: {
    upsert: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn(),
  },
  customer: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
  },
  vehicle: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  vehicleParty: {
    findMany: vi.fn(),
    create: vi.fn(),
  },
  workshopOrder: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
  site: {
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  legalEntity: {
    create: vi.fn(),
    findFirst: vi.fn(),
  },
  tenant: {
    findFirst: vi.fn(),
  },
  workshopOpeningHour: {
    findMany: vi.fn(),
    createMany: vi.fn(),
    updateMany: vi.fn(),
  },
  workshopHoliday: {
    createMany: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  workshopBookingRequest: {
    findMany: vi.fn(),
  },
  workshopAppointmentType: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  leaveRequest: {
    findMany: vi.fn(),
  },
  employeeProductivity: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  bay: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
  employee: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  tyreSet: {
    findMany: vi.fn(),
  },
  tyreMeasurement: {
    groupBy: vi.fn(),
    findMany: vi.fn(),
  },
  storageLocation: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    createMany: vi.fn(),
  },
  standardFee: { findFirst: vi.fn().mockResolvedValue(null) },
  workshopTask: {
    findFirstOrThrow: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  catalogItem: {
    findMany: vi.fn(),
  },
  vehicleLedgerEntry: {
    findFirst: vi.fn(),
  },
  catalogItemDefaultLocation: {
    findMany: vi.fn().mockResolvedValue([]),
  },
  inventoryStock: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
  },
  inventoryTransaction: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
  },
  tenantMember: {
    findFirst: vi.fn(),
  },
  siteMembership: {
    findFirst: vi.fn(),
  },
  partsReservation: {
    findMany: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  invoice: { findMany: () => Promise.resolve([]) },
  workshopTaskLineItem: {
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  workshopCheckIn: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  inspectionTemplate: {
    findFirst: vi.fn(),
  },
  workshopInspection: {
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  workshopInspectionItem: {
    findMany: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  },
  workshopMedia: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  laborOperation: {
    count: vi.fn(),
    findMany: vi.fn(async () => []),
  },
  laborCategory: { findMany: vi.fn(async () => []) },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
};

export const mockInvoices = {
  createDraftInvoice: vi.fn(),
};

export const mockLedgerService = {
  recordTransactions: vi.fn(),
};

export const mockVehicleLedger = {
  append: vi.fn(),
  completeStockPrep: vi.fn(),
};

export const mockTenantContext = {
  getTenantId: vi
    .fn()
    .mockResolvedValue('00000000-0000-0000-0000-000000000001'),
  getRequiredTenantId: vi
    .fn()
    .mockReturnValue('00000000-0000-0000-0000-000000000001'),
  getAuthenticatedUser: vi.fn().mockReturnValue({
    userId: 'u-1',
    email: 'admin@example.com',
    tenantId: '00000000-0000-0000-0000-000000000001',
    role: 'ADMIN',
  }),
};

export const mockSiteContext = {
  getSiteId: vi.fn().mockResolvedValue('site-1'),
  listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
};

export function resetWorkshopMocks() {
  vi.clearAllMocks();
  mockSiteContext.getSiteId.mockResolvedValue('site-1');
  mockSiteContext.listAuthorizedSiteIds.mockResolvedValue(['site-1']);
  mockPrisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) =>
    cb(mockPrisma),
  );
  mockPrisma.workshopSafetyDefect.findMany.mockResolvedValue([]);
  mockPrisma.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
  mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([]);
  mockPrisma.workshopTask.findMany.mockResolvedValue([]);
  mockPrisma.brand.findFirst.mockResolvedValue(null);
  mockPrisma.laborEntry.findMany.mockResolvedValue([]);
  mockPrisma.workshopEstimate.findMany.mockResolvedValue([]);
  mockPrisma.externalIdMapping.findMany.mockResolvedValue([]);
  mockPrisma.workshopInspectionItem.findMany.mockResolvedValue([]);
  mockPrisma.vehicleMakeAlias.findFirst.mockResolvedValue(null);
  // setOwnerInTx: vehicle row lock, empty OWNER timeline, a created OWNER row.
  mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 1 });
  mockPrisma.vehicleParty.findMany.mockResolvedValue([]);
  mockPrisma.vehicleNotice.findMany.mockResolvedValue([]);
  mockPrisma.vehicleParty.create.mockImplementation(
    ({ data }: { data: object }) => ({ id: 'p-new', ...data }),
  );
}

export const workshopPrismaProvider = {
  provide: PrismaService,
  useValue: mockPrisma,
};
export const workshopTenantProvider = {
  provide: TenantContextService,
  useValue: mockTenantContext,
};
export const workshopSiteProvider = {
  provide: SiteContextService,
  useValue: mockSiteContext,
};
export const workshopAuthorizedSiteProvider = {
  provide: AuthorizedSiteContextService,
  useValue: mockSiteContext,
};
export const workshopInvoiceProvider = {
  provide: InvoicesService,
  useValue: mockInvoices,
};
export const workshopLedgerProvider = {
  provide: LedgerService,
  useValue: mockLedgerService,
};
export const workshopVehicleLedgerProvider = {
  provide: VehicleLedgerService,
  useValue: mockVehicleLedger,
};
export const workshopPositionPlanProvider = {
  provide: WorkshopPositionPlanService,
  useValue: { fulfillDeferredReservationsOnIntake: vi.fn() },
};

export {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
};
