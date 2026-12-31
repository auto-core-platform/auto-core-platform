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
  brand: { findFirst: jest.fn() },
  vehicleMakeAlias: { findFirst: jest.fn() },
  notificationOutbox: { createMany: jest.fn() },
  vehicleNotice: {
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  auditLog: { create: jest.fn(), findFirst: jest.fn() },
  workshopEstimate: { findFirst: jest.fn(), findMany: jest.fn() },
  workshopSafetyDefect: { findMany: jest.fn(), updateMany: jest.fn() },
  laborEntry: { findMany: jest.fn() },
  externalIdMapping: { findMany: jest.fn() },
  financeSettings: {
    upsert: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
    update: jest.fn(),
  },
  customer: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
  },
  vehicle: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    updateMany: jest.fn(),
  },
  vehicleParty: {
    findMany: jest.fn(),
    create: jest.fn(),
  },
  workshopOrder: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findFirstOrThrow: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  },
  site: {
    findFirst: jest.fn(),
    findFirstOrThrow: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  legalEntity: {
    create: jest.fn(),
    findFirst: jest.fn(),
  },
  tenant: {
    findFirst: jest.fn(),
  },
  workshopOpeningHour: {
    findMany: jest.fn(),
    createMany: jest.fn(),
    updateMany: jest.fn(),
  },
  workshopHoliday: {
    createMany: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  workshopBookingRequest: {
    findMany: jest.fn(),
  },
  workshopAppointmentType: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  leaveRequest: {
    findMany: jest.fn(),
  },
  employeeProductivity: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  bay: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
  employee: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  tyreSet: {
    findMany: jest.fn(),
  },
  tyreMeasurement: {
    groupBy: jest.fn(),
    findMany: jest.fn(),
  },
  storageLocation: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    createMany: jest.fn(),
  },
  standardFee: { findFirst: jest.fn().mockResolvedValue(null) },
  workshopTask: {
    findFirstOrThrow: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  catalogItem: {
    findMany: jest.fn(),
  },
  vehicleLedgerEntry: {
    findFirst: jest.fn(),
  },
  catalogItemDefaultLocation: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  inventoryStock: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  inventoryTransaction: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
  },
  tenantMember: {
    findFirst: jest.fn(),
  },
  siteMembership: {
    findFirst: jest.fn(),
  },
  partsReservation: {
    findMany: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  invoice: { findMany: () => Promise.resolve([]) },
  workshopTaskLineItem: {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  workshopCheckIn: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  inspectionTemplate: {
    findFirst: jest.fn(),
  },
  workshopInspection: {
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
    deleteMany: jest.fn(),
  },
  workshopInspectionItem: {
    findMany: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  },
  workshopMedia: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  laborOperation: {
    count: jest.fn(),
    findMany: jest.fn(async () => []),
  },
  laborCategory: { findMany: jest.fn(async () => []) },
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
};

export const mockInvoices = {
  createDraftInvoice: jest.fn(),
};

export const mockLedgerService = {
  recordTransactions: jest.fn(),
};

export const mockVehicleLedger = {
  append: jest.fn(),
  completeStockPrep: jest.fn(),
};

export const mockTenantContext = {
  getTenantId: jest
    .fn()
    .mockResolvedValue('00000000-0000-0000-0000-000000000001'),
  getRequiredTenantId: jest
    .fn()
    .mockReturnValue('00000000-0000-0000-0000-000000000001'),
  getAuthenticatedUser: jest.fn().mockReturnValue({
    userId: 'u-1',
    email: 'admin@example.com',
    tenantId: '00000000-0000-0000-0000-000000000001',
    role: 'ADMIN',
  }),
};

export const mockSiteContext = {
  getSiteId: jest.fn().mockResolvedValue('site-1'),
  listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
};

export function resetWorkshopMocks() {
  jest.clearAllMocks();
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
  useValue: { fulfillDeferredReservationsOnIntake: jest.fn() },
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
