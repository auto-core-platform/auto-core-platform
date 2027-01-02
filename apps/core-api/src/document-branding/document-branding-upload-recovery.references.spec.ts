import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { RequestContextService } from '../common/services/request-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { DocumentBrandingAssetStorage } from './document-branding-asset-storage.js';
import { DocumentBrandingUploadTaskService } from './document-branding-upload-task.service.js';
import { DocumentBrandingUploadRecoveryService } from './document-branding-upload-recovery.service.js';
import { DocumentBrandingAssetCleanupService } from './document-branding-asset-cleanup.service.js';
import { DocumentBrandingUploadRequeueService } from './document-branding-upload-requeue.service.js';
import { cronJobLockTestStub } from '../scheduler/cron-job-lock.test-helpers.js';

describe('DocumentBrandingUploadRecoveryService', () => {
  const tenant = { id: 'tenant-1' };
  const systemPrisma = {
    tenant: { findMany: vi.fn().mockResolvedValue([tenant]) },
    ...cronJobLockTestStub(),
  } as unknown as SystemPrismaService;
  const requestContext = new RequestContextService();
  const prisma = {
    documentBrandQuotaEvent: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    documentBrandAsset: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(),
  } as unknown as PrismaService;
  const storage = {
    deleteGeneration: vi.fn(),
  } as unknown as DocumentBrandingAssetStorage;
  const tasks = {
    enqueue: vi.fn().mockResolvedValue(undefined),
  } as unknown as DocumentBrandingUploadTaskService;
  let service: DocumentBrandingUploadRecoveryService;

  beforeEach(() => {
    vi.clearAllMocks();
    (systemPrisma.tenant.findMany as Mock).mockResolvedValue([tenant]);
    (prisma.documentBrandAsset.findMany as Mock)
      .mockResolvedValueOnce([{ id: 'asset-1', tenant_id: 'tenant-1' }])
      .mockResolvedValueOnce([])
      .mockResolvedValue([]);
    service = new DocumentBrandingUploadRecoveryService(
      prisma,
      systemPrisma,
      requestContext,
      new DocumentBrandingUploadRequeueService(prisma, tasks),
      new DocumentBrandingAssetCleanupService(prisma, storage),
    );
  });

  it('fails closed when an expired asset is still referenced', async () => {
    (prisma.documentBrandAsset.findMany as Mock)
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'asset-1', tenant_id: 'tenant-1', legal_entity_id: 'entity-1' },
      ])
      .mockResolvedValue([]);
    (prisma.$transaction as Mock).mockImplementation(async (callback) =>
      callback({
        legalEntity: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: 'entity-1', is_active: true }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        documentBrandAsset: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'asset-1',
            state: 'REJECTED',
            expires_at: new Date(0),
          }),
          updateMany: vi.fn(),
        },
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue({ id: 'profile-1' }),
        },
        invoiceBrandAssetReference: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
        dunningNotice: { findFirst: vi.fn().mockResolvedValue(null) },
        documentBrandExtraction: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      }),
    );
    await service.recoverAndClean();
    expect(storage.deleteGeneration).not.toHaveBeenCalled();
  });

  it('terminalizes source-backed jobs and clears their source reference at source expiry', async () => {
    (prisma.documentBrandAsset.findMany as Mock)
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 'source-1', tenant_id: 'tenant-1', legal_entity_id: 'entity-1' },
      ])
      .mockResolvedValue([]);
    const extractionUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const assetUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    const asset = {
      id: 'source-1',
      tenant_id: 'tenant-1',
      legal_entity_id: 'entity-1',
      purpose: 'SOURCE',
      state: 'READY',
      expires_at: new Date(Date.now() - 1_000),
      bucket: 'private-branding',
      object_key: 'source/1.png',
      object_generation: '10',
      quarantine_bucket: null,
      quarantine_object_key: null,
      quarantine_object_generation: null,
    };
    const txAssetFindFirst = vi.fn(({ where }) =>
      Promise.resolve(where.state === 'DELETING' ? { ...asset, state: 'DELETING' } : asset),
    );
    (prisma.$transaction as Mock).mockImplementation(async (callback) =>
      callback({
        legalEntity: {
          findFirst: vi.fn().mockResolvedValue({ id: 'entity-1', is_active: true }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        documentBrandAsset: {
          findFirst: txAssetFindFirst,
          updateMany: assetUpdateMany,
        },
        documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
        invoiceBrandAssetReference: { findFirst: vi.fn().mockResolvedValue(null) },
        dunningNotice: { findFirst: vi.fn().mockResolvedValue(null) },
        documentBrandExtraction: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: extractionUpdateMany,
        },
      }),
    );

    await service.recoverAndClean();

    expect(extractionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ state: { in: ['QUEUED', 'RUNNING'] } }),
        data: expect.objectContaining({ state: 'FAILED', failure_code: 'BRAND_SOURCE_EXPIRED' }),
      }),
    );
    expect(extractionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { source_asset_id: null } }),
    );
    expect(assetUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { source_asset_id: null } }),
    );
  });

  it.each([
    {
      state: 'REJECTED',
      description: 'transitioning an expired asset to DELETING',
    },
    {
      state: 'DELETING',
      description: 'deleting an already-DELETING asset on retry',
    },
  ])(
    'committed invoice reference prevents cleanup from $description',
    async ({ state }) => {
      (prisma.documentBrandAsset.findMany as Mock)
        .mockReset()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'asset-1',
            tenant_id: 'tenant-1',
            legal_entity_id: 'entity-1',
          },
        ])
        .mockResolvedValueOnce([]);
      const current = {
        id: 'asset-1',
        tenant_id: 'tenant-1',
        legal_entity_id: 'entity-1',
        state,
        expires_at: new Date(Date.now() - 1_000),
        bucket: 'branding',
        object_key: 'logo/asset-1.png',
        object_generation: '9',
        quarantine_bucket: null,
        quarantine_object_key: null,
        quarantine_object_generation: null,
      };
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      (prisma.$transaction as Mock).mockImplementation(async (callback) =>
        callback({
          legalEntity: {
            findFirst: vi
              .fn()
              .mockResolvedValue({ id: 'entity-1', is_active: true }),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          documentBrandAsset: {
            findFirst: vi
              .fn()
              .mockResolvedValueOnce(current)
              .mockResolvedValueOnce(null),
            updateMany,
          },
          documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
          invoiceBrandAssetReference: {
            findFirst: vi.fn().mockResolvedValue({ id: 'reference-1' }),
          },
          dunningNotice: { findFirst: vi.fn().mockResolvedValue(null) },
          documentBrandExtraction: {
            findFirst: vi.fn().mockResolvedValue(null),
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
        }),
      );

      await service.recoverAndClean();

      expect(updateMany).not.toHaveBeenCalled();
      expect(storage.deleteGeneration).not.toHaveBeenCalled();
    },
  );

  it('rechecks committed invoice references under the entity lock before generation deletion', async () => {
    (prisma.documentBrandAsset.findMany as Mock)
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'asset-1',
          tenant_id: 'tenant-1',
          legal_entity_id: 'entity-1',
        },
      ])
      .mockResolvedValueOnce([]);
    const current = {
      id: 'asset-1',
      tenant_id: 'tenant-1',
      legal_entity_id: 'entity-1',
      state: 'REJECTED',
      expires_at: new Date(Date.now() - 1_000),
      bucket: 'branding',
      object_key: 'logo/asset-1.png',
      object_generation: '9',
      quarantine_bucket: null,
      quarantine_object_key: null,
      quarantine_object_generation: null,
    };
    const invoiceReferenceFindFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'reference-created-after-transition' });
    const lockOrder: string[] = [];
    const markDeleting = vi.fn().mockImplementation(async () => {
      lockOrder.push('mark-deleting');
      current.state = 'DELETING';
      return { count: 1 };
    });
    (prisma.$transaction as Mock).mockImplementation(async (callback) =>
      callback({
        legalEntity: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ id: 'entity-1', is_active: true }),
          updateMany: vi.fn().mockImplementation(async () => {
            lockOrder.push('entity-lock');
            return { count: 1 };
          }),
        },
        documentBrandAsset: {
          findFirst: vi.fn(({ where }) => {
            lockOrder.push('asset-read');
            if (where.source_asset_id) return Promise.resolve(null);
            if (where.state === 'DELETING') {
              return Promise.resolve({ ...current, state: 'DELETING' });
            }
            return Promise.resolve(current);
          }),
          updateMany: markDeleting,
        },
        documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
        invoiceBrandAssetReference: {
          findFirst: vi.fn(async (...args) => {
            lockOrder.push('invoice-reference-check');
            return invoiceReferenceFindFirst(...args);
          }),
        },
        dunningNotice: { findFirst: vi.fn().mockResolvedValue(null) },
        documentBrandExtraction: {
          findFirst: vi.fn().mockResolvedValue(null),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      }),
    );

    await service.recoverAndClean();

    expect(invoiceReferenceFindFirst).toHaveBeenCalledTimes(2);
    expect(storage.deleteGeneration).not.toHaveBeenCalled();
    expect(lockOrder).toEqual([
      'entity-lock',
      'asset-read',
      'asset-read',
      'invoice-reference-check',
      'mark-deleting',
      'entity-lock',
      'asset-read',
      'asset-read',
      'invoice-reference-check',
    ]);
  });
});
