import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { MechanicMediaStorage } from './mechanic-media.storage.js';

import type { MechanicSiteAccessService } from './mechanic-site-access.service.js';

export const MEMBER_SITE_ID = 'site-1';

/** Plain object (not jest.fn), so `jest.resetAllMocks()` cannot wipe it. */
export const mockSiteAccess = {
  memberSiteIds: () => Promise.resolve([MEMBER_SITE_ID]),
} as unknown as MechanicSiteAccessService;

export const TENANT_ID = 'tenant-1';
export const MECHANIC_ID = 'mechanic-employee-1';
export const TASK_ID = 'task-1';
export const ORDER_ID = 'order-1';

export const mockPrisma = {
  employee: { findFirst: jest.fn() },
  workshopTask: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  },
  invoice: { findMany: () => Promise.resolve([]) },
  auditLog: { create: jest.fn(), findFirst: jest.fn() },
  workshopTaskLineItem: {
    create: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  catalogItem: { findFirst: jest.fn(), findMany: jest.fn() },
  partsReservation: {
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn(),
  },
  inventoryStock: { findMany: jest.fn() },
  catalogItemDefaultLocation: { findMany: jest.fn() },
  workshopInspection: { findFirst: jest.fn() },
  workshopInspectionItem: { updateMany: jest.fn(), findMany: jest.fn() },
  workshopMedia: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    delete: jest.fn(),
  },
  agentProposal: {
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  workshopEstimateVersion: { findFirst: jest.fn().mockResolvedValue(null) },
  workshopSafetyDefect: { upsert: jest.fn() },
  workshopVoiceNoteDraft: {
    create: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
  attendanceEvent: { findFirst: jest.fn(), create: jest.fn() },
  employeeWorkSchedule: { findFirst: jest.fn() },
  site: { findFirst: jest.fn() },
  leaveRequest: { findMany: jest.fn() },
  laborEntry: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  workshopOrder: { findFirst: jest.fn(), updateMany: jest.fn() },
  workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
  $queryRaw: jest.fn().mockResolvedValue([]),
  $executeRaw: jest.fn().mockResolvedValue(1),
  $transaction: jest.fn(),
} as unknown as PrismaService;

export const mockTenantContext = {
  getAuthenticatedUser: jest.fn(),
  getTenantId: jest.fn().mockResolvedValue(TENANT_ID),
} as unknown as TenantContextService;

export const mockRealtimeService = {
  emitEntityUpdated: jest.fn(),
} as unknown as DashboardRealtimeService;

export const mockNotificationOutbox = {
  enqueueInTx: jest
    .fn()
    .mockResolvedValue({ blocked: false, id: 'notification-1', created: true }),
};

export const mockMediaStorage = {
  generateUploadPolicy: jest.fn(),
  generateSignedReadUrl: jest.fn(),
  deleteObjectIfExists: jest.fn(),
} as unknown as MechanicMediaStorage;

export const mockVoiceTranslationService = {
  getTargetLanguageCode: jest.fn().mockResolvedValue('de'),
  translateVoiceNote: jest.fn(),
} as unknown as import('../voice-translation/voice-translation.service.js').VoiceTranslationService;

export const mockVehicleLedger = {
  completeStockPrep: jest.fn(),
} as unknown as import('../vehicle-stock/vehicle-ledger.service.js').VehicleLedgerService;
