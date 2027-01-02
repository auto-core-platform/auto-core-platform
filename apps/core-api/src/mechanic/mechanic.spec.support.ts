import { vi } from 'vitest';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { MechanicMediaStorage } from './mechanic-media.storage.js';

import type { MechanicSiteAccessService } from './mechanic-site-access.service.js';

export const MEMBER_SITE_ID = 'site-1';

/** Plain object (not vi.fn), so `vi.resetAllMocks()` cannot wipe it. */
export const mockSiteAccess = {
  memberSiteIds: () => Promise.resolve([MEMBER_SITE_ID]),
} as unknown as MechanicSiteAccessService;

export const TENANT_ID = 'tenant-1';
export const MECHANIC_ID = 'mechanic-employee-1';
export const TASK_ID = 'task-1';
export const ORDER_ID = 'order-1';

export const mockPrisma = {
  employee: { findFirst: vi.fn() },
  workshopTask: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  },
  invoice: { findMany: () => Promise.resolve([]) },
  auditLog: { create: vi.fn(), findFirst: vi.fn() },
  workshopTaskLineItem: {
    create: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
  },
  catalogItem: { findFirst: vi.fn(), findMany: vi.fn() },
  partsReservation: {
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
  },
  inventoryStock: { findMany: vi.fn() },
  catalogItemDefaultLocation: { findMany: vi.fn() },
  workshopInspection: { findFirst: vi.fn() },
  workshopInspectionItem: { updateMany: vi.fn(), findMany: vi.fn() },
  workshopMedia: {
    create: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    delete: vi.fn(),
  },
  agentProposal: {
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
  },
  workshopEstimateVersion: { findFirst: vi.fn().mockResolvedValue(null) },
  workshopSafetyDefect: { upsert: vi.fn() },
  workshopVoiceNoteDraft: {
    create: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  },
  attendanceEvent: { findFirst: vi.fn(), create: vi.fn() },
  employeeWorkSchedule: { findFirst: vi.fn() },
  site: { findFirst: vi.fn() },
  leaveRequest: { findMany: vi.fn() },
  laborEntry: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  workshopOrder: { findFirst: vi.fn(), updateMany: vi.fn() },
  workshopEstimate: { findFirst: vi.fn().mockResolvedValue(null) },
  $queryRaw: vi.fn().mockResolvedValue([]),
  $executeRaw: vi.fn().mockResolvedValue(1),
  $transaction: vi.fn(),
} as unknown as PrismaService;

export const mockTenantContext = {
  getAuthenticatedUser: vi.fn(),
  getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
} as unknown as TenantContextService;

export const mockRealtimeService = {
  emitEntityUpdated: vi.fn(),
} as unknown as DashboardRealtimeService;

export const mockNotificationOutbox = {
  enqueueInTx: vi
    .fn()
    .mockResolvedValue({ blocked: false, id: 'notification-1', created: true }),
};

export const mockMediaStorage = {
  generateUploadPolicy: vi.fn(),
  generateSignedReadUrl: vi.fn(),
  deleteObjectIfExists: vi.fn(),
} as unknown as MechanicMediaStorage;

export const mockVoiceTranslationService = {
  getTargetLanguageCode: vi.fn().mockResolvedValue('de'),
  translateVoiceNote: vi.fn(),
} as unknown as import('../voice-translation/voice-translation.service.js').VoiceTranslationService;

export const mockVehicleLedger = {
  completeStockPrep: vi.fn(),
} as unknown as import('../vehicle-stock/vehicle-ledger.service.js').VehicleLedgerService;
