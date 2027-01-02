import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DocumentBrandExtractionState, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { DocumentBrandingExtractionProvider } from './document-branding-extraction-provider.js';
import { DocumentBrandingExtractionService } from './document-branding-extraction.service.js';

describe('DocumentBrandingExtractionService', () => {
  const provider: DocumentBrandingExtractionProvider & {
    isAvailable: Mock;
    getMetadata: Mock;
    extract: Mock;
  } = {
    isAvailable: vi.fn().mockReturnValue(false),
    getMetadata: vi.fn().mockReturnValue({ providerId: 'disabled', modelId: 'none' }),
    extract: vi.fn(),
  };
  const prisma = {
    legalEntity: {
      findFirst: vi.fn().mockResolvedValue({ id: 'entity-1', is_active: true }),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ id: 'membership-1' }),
    },
    documentBrandAsset: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'source-1',
        state: 'READY',
        expires_at: new Date(Date.now() + 60_000),
      }),
    },
    documentBrandExtraction: { findFirst: vi.fn() },
  } as unknown as PrismaService;
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue({ role: 'OWNER', userId: 'firebase-user-1' }),
  } as unknown as TenantContextService;

  let service: DocumentBrandingExtractionService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(provider.isAvailable).mockReturnValue(false);
    service = new DocumentBrandingExtractionService(
      prisma,
      tenantContext,
      provider,
    );
  });

  it('rejects creation with the unavailable contract when no provider is approved', async () => {
    await expect(
      service.create(
        'entity-1',
        { sourceAssetId: 'source-1', expectedRevision: 0 },
        'aut324-disabled',
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(provider.extract).not.toHaveBeenCalled();
  });

  it('leaves dispatch markers empty until the queued extraction is enqueued', async () => {
    vi.mocked(provider.isAvailable).mockReturnValue(true);
    const queuedExtraction = {
      id: 'extraction-1',
      state: 'QUEUED',
      attempt_count: 0,
      proposal: null,
      warning_codes: [],
      base_revision: 0,
      createdAt: new Date(),
      completed_at: null,
      expires_at: null,
      failure_code: null,
    };
    const createExtraction = vi.fn().mockResolvedValue(queuedExtraction);
    const transaction = {
      legalEntity: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      documentBrandAsset: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'source-1',
          state: 'READY',
          expires_at: new Date(Date.now() + 60_000),
        }),
      },
      documentBrandExtraction: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: createExtraction,
      },
      documentBrandProfile: {
        findFirst: vi.fn().mockResolvedValue({ revision: 0 }),
      },
      documentBrandQuotaLock: { upsert: vi.fn() },
      documentBrandQuotaEvent: {
        deleteMany: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(),
      },
    };
    const prismaWithTransaction = prisma as unknown as {
      $transaction: Mock;
    };
    prismaWithTransaction.$transaction = vi.fn((callback) =>
      callback(transaction),
    );
    const tasks = { enqueue: vi.fn().mockRejectedValue(new Error('offline')) };
    service = new DocumentBrandingExtractionService(
      prisma,
      tenantContext,
      provider,
      tasks as never,
    );

    await service.create(
      'entity-1',
      { sourceAssetId: 'source-1', expectedRevision: 0 },
      'aut324-dispatch-state',
    );

    expect(createExtraction).toHaveBeenCalledWith({
      data: expect.objectContaining({
        dispatched_at: null,
        dispatch_count: 0,
      }),
    });
    expect(tasks.enqueue).toHaveBeenCalledWith({
      extractionId: 'extraction-1',
      legalEntityId: 'entity-1',
      tenantId: 'tenant-1',
      expectedAttemptCount: 0,
    });
  });

  it('recovers an idempotency collision and enqueues the recovered queued row', async () => {
    const dto = { sourceAssetId: 'source-1', expectedRevision: 0 };
    const extraction = makeExtraction({
      id: 'existing-extraction',
      state: 'QUEUED',
      request_hash: createHash('sha256').update(JSON.stringify(dto)).digest('hex'),
    });
    const uniqueError = makeUniqueConstraintError(
      'document_brand_extractions_idempotency_key',
    );
    const transaction = vi.fn().mockRejectedValue(uniqueError);
    (prisma as unknown as { $transaction: Mock }).$transaction = transaction;
    vi.mocked(prisma.documentBrandExtraction.findFirst).mockResolvedValueOnce(
      extraction,
    );
    vi.mocked(provider.isAvailable).mockReturnValue(true);
    const tasks = { enqueue: vi.fn().mockResolvedValue(undefined) };
    service = new DocumentBrandingExtractionService(
      prisma,
      tenantContext,
      provider,
      tasks as never,
    );

    const result = await service.create('entity-1', dto, 'same-key');

    expect(prisma.documentBrandExtraction.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        legal_entity_id: 'entity-1',
        idempotency_key: 'same-key',
      },
    });
    expect(tasks.enqueue).toHaveBeenCalledWith({
      extractionId: 'existing-extraction',
      legalEntityId: 'entity-1',
      tenantId: 'tenant-1',
      expectedAttemptCount: 0,
    });
    expect(result.id).toBe('existing-extraction');
  });

  it('rejects an idempotency collision when the existing request hash differs', async () => {
    const uniqueError = makeUniqueConstraintError(
      'document_brand_extractions_idempotency_key',
    );
    (prisma as unknown as { $transaction: Mock }).$transaction = vi
      .fn()
      .mockRejectedValue(uniqueError);
    vi.mocked(prisma.documentBrandExtraction.findFirst).mockResolvedValueOnce(
      makeExtraction({ request_hash: 'different-request-hash' }),
    );
    vi.mocked(provider.isAvailable).mockReturnValue(true);

    await expect(
      service.create(
        'entity-1',
        { sourceAssetId: 'source-1', expectedRevision: 0 },
        'same-key',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BRAND_IDEMPOTENCY_CONFLICT' },
    });
  });

  it('maps the active extraction unique index collision to busy', async () => {
    (prisma as unknown as { $transaction: Mock }).$transaction = vi
      .fn()
      .mockRejectedValue(
        makeUniqueConstraintError('document_brand_extractions_one_active_per_entity'),
      );
    vi.mocked(provider.isAvailable).mockReturnValue(true);

    await expect(
      service.create(
        'entity-1',
        { sourceAssetId: 'source-1', expectedRevision: 0 },
        'new-key',
      ),
    ).rejects.toMatchObject({
      response: { code: 'BRAND_EXTRACTION_BUSY' },
    });
  });

  it('rethrows an unrelated unique index error unchanged', async () => {
    const unrelatedError = makeUniqueConstraintError('unrelated_unique_index');
    (prisma as unknown as { $transaction: Mock }).$transaction = vi
      .fn()
      .mockRejectedValue(unrelatedError);
    vi.mocked(provider.isAvailable).mockReturnValue(true);

    await expect(
      service.create(
        'entity-1',
        { sourceAssetId: 'source-1', expectedRevision: 0 },
        'new-key',
      ),
    ).rejects.toBe(unrelatedError);
  });

  it.each(['RUNNING', 'SUCCEEDED'])(
    'does not enqueue a recovered %s extraction',
    async (state) => {
    const dto = { sourceAssetId: 'source-1', expectedRevision: 0 };
    const extraction = makeExtraction({
      state,
      request_hash: createHash('sha256').update(JSON.stringify(dto)).digest('hex'),
    });
    (prisma as unknown as { $transaction: Mock }).$transaction = vi
      .fn()
      .mockRejectedValue(
        makeUniqueConstraintError('document_brand_extractions_idempotency_key'),
      );
    vi.mocked(prisma.documentBrandExtraction.findFirst).mockResolvedValueOnce(
      extraction,
    );
    vi.mocked(provider.isAvailable).mockReturnValue(true);
    const tasks = { enqueue: vi.fn().mockResolvedValue(undefined) };
    service = new DocumentBrandingExtractionService(
      prisma,
      tenantContext,
      provider,
      tasks as never,
    );

    await service.create('entity-1', dto, 'same-key');

    expect(tasks.enqueue).not.toHaveBeenCalled();
    },
  );
});

function makeUniqueConstraintError(index: string) {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '7.10.0',
    meta: {
      driverAdapterError: {
        cause: { constraint: { index } },
      },
    },
  });
}

function makeExtraction(overrides: Record<string, unknown> = {}) {
  return {
    id: 'extraction-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'entity-1',
    source_asset_id: null,
    proposal_logo_asset_id: null,
    requested_by_user_id: null,
    base_revision: 0,
    idempotency_key: 'idempotency-key-1',
    state: DocumentBrandExtractionState.QUEUED,
    request_hash: 'hash',
    proposal: null,
    warning_codes: [],
    failure_code: null,
    provider_id: null,
    model_id: null,
    prompt_version: null,
    attempt_count: 0,
    dispatch_count: 0,
    lease_token: null,
    lease_until: null,
    dispatched_at: null,
    completed_at: null,
    expires_at: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
