import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopEstimateStatus } from '@prisma/client';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../document-branding/theme-v1.js';
import {
  HARNESS_ORDER_ID,
  createHarnessTx,
  laborLineOrder,
  readyAtLegalEntity,
} from './workshop-estimate.service.spec.support.js';
import { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { hashWorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import {
  buildEstimateSnapshot,
  estimateBrandingFixture,
  sha256Hex,
} from './workshop-estimate.spec.support.js';

const TENANT_ID = 'tenant-1';
const SITE_ID = 'site-1';
const VERSION_ID = 'version-1';
const LEGAL_ENTITY_ID = 'entity-1';
const SCOPE = { tenantId: TENANT_ID, siteId: SITE_ID };
const SAFE_ERROR =
  'PDF generation failed. Please try again or contact support.';
const PDF_BYTES = Buffer.from('%PDF-1.4 workshop estimate fixture');
const LOGO_BYTES = Buffer.from('frozen logo fixture');
const ARCHIVED_AT = new Date('2026-10-10T08:05:00.000Z');

const SNAPSHOT = buildEstimateSnapshot();
const SNAPSHOT_SHA256 = hashWorkshopEstimateSnapshot(SNAPSHOT);
const ARCHIVE_KEY = `workshop-estimates/${TENANT_ID}/${VERSION_ID}/${SNAPSHOT_SHA256}.pdf`;

const LOGO_FIXTURE = {
  asset_id: 'asset-1',
  bucket: 'brand-assets',
  key: 'logos/asset-1.png',
  generation: '17',
  sha256: sha256Hex(LOGO_BYTES),
  mime_type: 'image/png' as const,
  width: 120,
  height: 40,
};
const LOGO_ASSET_METADATA = {
  bucket: LOGO_FIXTURE.bucket,
  object_key: LOGO_FIXTURE.key,
  object_generation: LOGO_FIXTURE.generation,
  sha256: LOGO_FIXTURE.sha256,
  detected_mime_type: LOGO_FIXTURE.mime_type,
  pixel_width: LOGO_FIXTURE.width,
  pixel_height: LOGO_FIXTURE.height,
};

function sentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: VERSION_ID,
    tenant_id: TENANT_ID,
    version: 1,
    status: WorkshopEstimateStatus.SENT,
    legal_entity_id: LEGAL_ENTITY_ID,
    snapshot: SNAPSHOT,
    snapshot_sha256: SNAPSHOT_SHA256,
    pdf_storage_bucket: null,
    pdf_storage_key: null,
    pdf_archive_generation: null,
    pdf_sha256: null,
    pdf_generated_at: null,
    estimate: { estimate_number: 'KV-2026-0001' },
    ...overrides,
  };
}

function archivedRow(overrides: Record<string, unknown> = {}) {
  return sentRow({
    pdf_storage_bucket: 'test-bucket',
    pdf_storage_key: ARCHIVE_KEY,
    pdf_archive_generation: '42',
    pdf_sha256: sha256Hex(PDF_BYTES),
    pdf_generated_at: ARCHIVED_AT,
    ...overrides,
  });
}

function draftRow(overrides: Record<string, unknown> = {}) {
  return sentRow({
    version: 2,
    status: WorkshopEstimateStatus.DRAFT,
    snapshot: null,
    snapshot_sha256: null,
    estimate: {
      estimate_number: 'KV-2026-0005',
      workshop_order_id: HARNESS_ORDER_ID,
    },
    ...overrides,
  });
}

function buildService() {
  const tx = createHarnessTx();
  tx.workshopOrder.findFirst.mockResolvedValue(laborLineOrder());
  tx.site.findFirst.mockResolvedValue({ legal_entity: readyAtLegalEntity() });
  const prisma = {
    $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
    workshopEstimateVersion: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workshopEstimateBrandAssetReference: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
  const renderer = {
    render: vi.fn().mockResolvedValue(PDF_BYTES),
    renderDraft: vi.fn().mockResolvedValue(PDF_BYTES),
  };
  const storage = {
    publishImmutableObject: vi.fn(
      async (input: {
        key: string;
        body: Buffer;
        customMetadata: Record<string, string>;
      }) => ({
        bucket: 'test-bucket',
        key: input.key,
        generation: '42',
        sha256: sha256Hex(input.body),
        customMetadata: {
          ...input.customMetadata,
          pdf_sha256: sha256Hex(input.body),
        },
      }),
    ),
    readImmutableObjectByKey: vi.fn(),
    readImmutableObjectGeneration: vi.fn(),
  };
  const cloudTasks = {
    isEnabled: vi.fn().mockReturnValue(false),
    enqueuePdfGeneration: vi.fn().mockResolvedValue({ taskId: 'task-1' }),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
  };
  const brandingStorage = {
    readGeneration: vi.fn(),
  };
  const estimateRealtime = {
    emitVersion: vi.fn().mockResolvedValue(undefined),
  };
  const service = new WorkshopEstimatePdfService(
    prisma as never,
    renderer as never,
    storage as never,
    cloudTasks as never,
    tenantContext as never,
    brandingStorage as never,
    estimateRealtime as never,
  );
  return {
    service,
    prisma,
    tx,
    renderer,
    storage,
    cloudTasks,
    brandingStorage,
    estimateRealtime,
  };
}

describe('WorkshopEstimatePdfService', () => {
  const previousBucket = process.env.INVOICE_PDF_BUCKET;

  beforeEach(() => {
    // The failure paths log by design. Keep the test output readable.
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (previousBucket === undefined) {
      delete process.env.INVOICE_PDF_BUCKET;
    } else {
      process.env.INVOICE_PDF_BUCKET = previousBucket;
    }
  });

  describe('requestGeneration', () => {
    it('refuses a DRAFT version before anything is queued, rendered or stored', async () => {
      const { service, prisma, renderer, cloudTasks, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({
          status: WorkshopEstimateStatus.DRAFT,
          snapshot: null,
          snapshot_sha256: null,
        }),
      );

      const error = await service
        .requestGeneration(SCOPE, VERSION_ID, { targetBaseUrl: '' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'ESTIMATE_PDF_NOT_SENT',
      });
      expect(renderer.render).not.toHaveBeenCalled();
      expect(cloudTasks.enqueuePdfGeneration).not.toHaveBeenCalled();
      expect(storage.publishImmutableObject).not.toHaveBeenCalled();
    });

    it('serves a stored archive without rendering or queueing again', async () => {
      const { service, prisma, renderer, cloudTasks } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(archivedRow());

      const result = await service.requestGeneration(SCOPE, VERSION_ID, {
        targetBaseUrl: 'https://worker.example.com/api',
      });

      expect(result).toEqual({
        mode: 'cached',
        versionId: VERSION_ID,
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        generatedAt: ARCHIVED_AT,
      });
      expect(renderer.render).not.toHaveBeenCalled();
      expect(cloudTasks.enqueuePdfGeneration).not.toHaveBeenCalled();
    });

    it('renders inline and stores the archive pointer when Cloud Tasks is disabled', async () => {
      const { service, prisma, renderer, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());

      const result = await service.requestGeneration(SCOPE, VERSION_ID, {
        targetBaseUrl: '',
      });

      expect(result).toMatchObject({
        mode: 'generated',
        versionId: VERSION_ID,
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
      });
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(storage.publishImmutableObject).toHaveBeenCalledWith(
        expect.objectContaining({
          key: ARCHIVE_KEY,
          contentType: 'application/pdf',
          customMetadata: {
            tenant_id: TENANT_ID,
            workshop_estimate_version_id: VERSION_ID,
            snapshot_sha256: SNAPSHOT_SHA256,
            document_kind: 'WORKSHOP_ESTIMATE',
          },
        }),
      );
      expect(prisma.workshopEstimateVersion.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: VERSION_ID,
            tenant_id: TENANT_ID,
            pdf_storage_key: null,
          },
          data: expect.objectContaining({
            pdf_storage_bucket: 'test-bucket',
            pdf_storage_key: ARCHIVE_KEY,
            pdf_archive_generation: '42',
            pdf_sha256: sha256Hex(PDF_BYTES),
            pdf_generation_error: null,
          }),
        }),
      );
    });

    it('queues the render when Cloud Tasks is enabled and the target is configured', async () => {
      const { service, prisma, renderer, cloudTasks } = buildService();
      cloudTasks.isEnabled.mockReturnValue(true);
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());

      const result = await service.requestGeneration(SCOPE, VERSION_ID, {
        targetBaseUrl: 'https://worker.example.com/api',
      });

      expect(result).toEqual({
        mode: 'enqueued',
        versionId: VERSION_ID,
        taskId: 'task-1',
      });
      expect(cloudTasks.enqueuePdfGeneration).toHaveBeenCalledWith({
        kind: 'workshop-estimate',
        resourceId: VERSION_ID,
        tenantId: TENANT_ID,
        targetBaseUrl: 'https://worker.example.com/api',
      });
      expect(renderer.render).not.toHaveBeenCalled();
    });

    it('looks the version up inside the active site scope', async () => {
      const { service, prisma } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(null);

      await expect(
        service.requestGeneration(SCOPE, VERSION_ID, { targetBaseUrl: '' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: VERSION_ID,
            tenant_id: TENANT_ID,
            estimate: { site_id: SITE_ID },
          },
        }),
      );
    });
  });

  describe('generateNow', () => {
    it('never renders a DRAFT version', async () => {
      const { service, prisma, renderer, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({ status: WorkshopEstimateStatus.DRAFT }),
      );

      await expect(
        service.generateNow(VERSION_ID, TENANT_ID),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(renderer.render).not.toHaveBeenCalled();
      expect(storage.publishImmutableObject).not.toHaveBeenCalled();
    });

    it('emits one ESTIMATE realtime event once the PDF is stored, none for an existing archive (AUT-2530)', async () => {
      process.env.INVOICE_PDF_BUCKET = 'test-bucket';
      const created = buildService();
      created.prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow(),
      );
      await created.service.generateNow(VERSION_ID, TENANT_ID);
      expect(created.estimateRealtime.emitVersion).toHaveBeenCalledTimes(1);
      expect(created.estimateRealtime.emitVersion).toHaveBeenCalledWith(
        TENANT_ID,
        VERSION_ID,
      );

      const existing = buildService();
      existing.prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        archivedRow(),
      );
      await existing.service.generateNow(VERSION_ID, TENANT_ID);
      expect(existing.estimateRealtime.emitVersion).not.toHaveBeenCalled();
    });

    it('never re-renders an archive that already exists', async () => {
      const { service, prisma, renderer, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(archivedRow());

      const result = await service.generateNow(VERSION_ID, TENANT_ID);

      expect(result).toEqual({
        versionId: VERSION_ID,
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        generatedAt: ARCHIVED_AT,
      });
      expect(renderer.render).not.toHaveBeenCalled();
      expect(storage.publishImmutableObject).not.toHaveBeenCalled();
      expect(prisma.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    });

    it('stores the safe error and skips the render when the stored snapshot no longer matches its hash', async () => {
      const { service, prisma, renderer } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({ snapshot_sha256: 'f'.repeat(64) }),
      );

      const error = await service
        .generateNow(VERSION_ID, TENANT_ID)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
      });
      expect(renderer.render).not.toHaveBeenCalled();
      expect(prisma.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
        where: { id: VERSION_ID, tenant_id: TENANT_ID },
        data: { pdf_generation_error: SAFE_ERROR },
      });
    });

    it('fails closed when the version does not reference its frozen logo', async () => {
      const { service, prisma, renderer, brandingStorage } = buildService();
      const snapshot = buildEstimateSnapshot({
        branding: { ...estimateBrandingFixture, logo: LOGO_FIXTURE },
      });
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({
          snapshot,
          snapshot_sha256: hashWorkshopEstimateSnapshot(snapshot),
        }),
      );
      prisma.workshopEstimateBrandAssetReference.findFirst.mockResolvedValue(
        null,
      );

      await expect(
        service.generateNow(VERSION_ID, TENANT_ID),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(brandingStorage.readGeneration).not.toHaveBeenCalled();
      expect(renderer.render).not.toHaveBeenCalled();
    });

    it('fails closed when the stored logo bytes do not match the frozen hash', async () => {
      const { service, prisma, renderer, brandingStorage } = buildService();
      const snapshot = buildEstimateSnapshot({
        branding: { ...estimateBrandingFixture, logo: LOGO_FIXTURE },
      });
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({
          snapshot,
          snapshot_sha256: hashWorkshopEstimateSnapshot(snapshot),
        }),
      );
      prisma.workshopEstimateBrandAssetReference.findFirst.mockResolvedValue({
        asset: LOGO_ASSET_METADATA,
      });
      brandingStorage.readGeneration.mockResolvedValue(Buffer.from('tampered'));

      await expect(
        service.generateNow(VERSION_ID, TENANT_ID),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(renderer.render).not.toHaveBeenCalled();
    });

    it('renders with the verified logo bytes, scoped to the version and legal entity', async () => {
      const { service, prisma, renderer, brandingStorage } = buildService();
      const snapshot = buildEstimateSnapshot({
        branding: { ...estimateBrandingFixture, logo: LOGO_FIXTURE },
      });
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        sentRow({
          snapshot,
          snapshot_sha256: hashWorkshopEstimateSnapshot(snapshot),
        }),
      );
      prisma.workshopEstimateBrandAssetReference.findFirst.mockResolvedValue({
        asset: LOGO_ASSET_METADATA,
      });
      brandingStorage.readGeneration.mockResolvedValue(LOGO_BYTES);

      await service.generateNow(VERSION_ID, TENANT_ID);

      expect(
        prisma.workshopEstimateBrandAssetReference.findFirst,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            legal_entity_id: LEGAL_ENTITY_ID,
            workshop_estimate_version_id: VERSION_ID,
            asset_id: LOGO_FIXTURE.asset_id,
          },
        }),
      );
      expect(brandingStorage.readGeneration).toHaveBeenCalledWith(
        LOGO_FIXTURE.bucket,
        LOGO_FIXTURE.key,
        LOGO_FIXTURE.generation,
      );
      expect(renderer.render).toHaveBeenCalledWith(
        expect.objectContaining({ logoPng: LOGO_BYTES }),
      );
    });

    it('adopts the identical object an earlier attempt published instead of overwriting it', async () => {
      process.env.INVOICE_PDF_BUCKET = 'test-bucket';
      const { service, prisma, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());
      storage.publishImmutableObject.mockRejectedValue(
        Object.assign(new Error('precondition failed'), { code: 412 }),
      );
      storage.readImmutableObjectByKey.mockResolvedValue({
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        generation: '41',
        sha256: sha256Hex(PDF_BYTES),
        customMetadata: {},
      });

      const result = await service.generateNow(VERSION_ID, TENANT_ID);

      expect(storage.publishImmutableObject).toHaveBeenCalledTimes(1);
      expect(storage.readImmutableObjectByKey).toHaveBeenCalledWith({
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        validateMetadata: expect.any(Function),
      });
      expect(result).toMatchObject({ bucket: 'test-bucket', key: ARCHIVE_KEY });
      expect(prisma.workshopEstimateVersion.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ pdf_archive_generation: '41' }),
        }),
      );

      const { validateMetadata } = storage.readImmutableObjectByKey.mock
        .calls[0][0] as {
        validateMetadata: (metadata: Record<string, string>) => boolean;
      };
      expect(
        validateMetadata({
          tenant_id: TENANT_ID,
          workshop_estimate_version_id: VERSION_ID,
          snapshot_sha256: SNAPSHOT_SHA256,
          document_kind: 'WORKSHOP_ESTIMATE',
        }),
      ).toBe(true);
      expect(
        validateMetadata({
          tenant_id: 'tenant-2',
          workshop_estimate_version_id: VERSION_ID,
          snapshot_sha256: SNAPSHOT_SHA256,
          document_kind: 'WORKSHOP_ESTIMATE',
        }),
      ).toBe(false);
    });

    it('returns the archive that a concurrent worker stored first', async () => {
      const { service, prisma, renderer } = buildService();
      prisma.workshopEstimateVersion.findFirst
        .mockResolvedValueOnce(sentRow())
        .mockResolvedValueOnce(archivedRow());
      prisma.workshopEstimateVersion.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.generateNow(VERSION_ID, TENANT_ID);

      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        versionId: VERSION_ID,
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        generatedAt: ARCHIVED_AT,
      });
    });

    it('stores only the safe error text when rendering fails, and rethrows', async () => {
      const { service, prisma, renderer } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());
      renderer.render.mockRejectedValue(
        new Error('chromium crashed at /secret/path'),
      );

      await expect(service.generateNow(VERSION_ID, TENANT_ID)).rejects.toThrow(
        'chromium crashed',
      );
      expect(prisma.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
        where: { id: VERSION_ID, tenant_id: TENANT_ID },
        data: { pdf_generation_error: SAFE_ERROR },
      });
      expect(
        JSON.stringify(prisma.workshopEstimateVersion.updateMany.mock.calls),
      ).not.toContain('chromium crashed');
    });
  });

  describe('getPdf', () => {
    it('reports that the PDF is not generated while no archive pointer exists', async () => {
      const { service, prisma, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());

      await expect(service.getPdf(SCOPE, VERSION_ID)).rejects.toMatchObject({
        status: 404,
        response: { code: 'ESTIMATE_PDF_NOT_GENERATED' },
      });
      expect(storage.readImmutableObjectGeneration).not.toHaveBeenCalled();
    });

    it('verifies the archive identity and checksum before streaming the bytes', async () => {
      const { service, prisma, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(archivedRow());
      storage.readImmutableObjectGeneration.mockResolvedValue({
        bucket: 'test-bucket',
        key: ARCHIVE_KEY,
        generation: '42',
        sha256: sha256Hex(PDF_BYTES),
        customMetadata: {},
        body: PDF_BYTES,
      });

      const result = await service.getPdf(SCOPE, VERSION_ID);

      expect(result.filename).toBe('Kostenvoranschlag-KV-2026-0001-v1.pdf');
      expect(result.contentType).toBe('application/pdf');
      expect(result.contentLength).toBe(PDF_BYTES.length);
      expect(storage.readImmutableObjectGeneration).toHaveBeenCalledWith(
        expect.objectContaining({
          bucket: 'test-bucket',
          key: ARCHIVE_KEY,
          generation: '42',
          expectedSha256: sha256Hex(PDF_BYTES),
        }),
      );

      const { validateMetadata } = storage.readImmutableObjectGeneration.mock
        .calls[0][0] as {
        validateMetadata: (metadata: Record<string, string>) => boolean;
      };
      expect(
        validateMetadata({
          tenant_id: TENANT_ID,
          workshop_estimate_version_id: VERSION_ID,
          snapshot_sha256: SNAPSHOT_SHA256,
          document_kind: 'WORKSHOP_ESTIMATE',
        }),
      ).toBe(true);
      expect(
        validateMetadata({
          tenant_id: TENANT_ID,
          workshop_estimate_version_id: VERSION_ID,
          snapshot_sha256: 'e'.repeat(64),
          document_kind: 'WORKSHOP_ESTIMATE',
        }),
      ).toBe(false);
    });

    it('refuses an archive whose key does not follow the frozen snapshot', async () => {
      const { service, prisma, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
        archivedRow({
          pdf_storage_key: `workshop-estimates/${TENANT_ID}/${VERSION_ID}/other.pdf`,
        }),
      );

      await expect(service.getPdf(SCOPE, VERSION_ID)).rejects.toThrow(
        'Estimate archive reference is inconsistent.',
      );
      expect(storage.readImmutableObjectGeneration).not.toHaveBeenCalled();
    });
  });

  describe('renderDraftPreview', () => {
    const LOGO_ASSET_ID = '3f1c2c9e-3a56-4c7e-9a0e-7d2f6d1b8a11';

    function withLogo(tx: ReturnType<typeof createHarnessTx>) {
      tx.documentBrandProfile.findFirst.mockResolvedValue({
        id: 'profile-1',
        active_revision: 1,
        active_theme: {
          ...DEFAULT_DOCUMENT_BRAND_THEME,
          logoAssetId: LOGO_ASSET_ID,
        },
        active_logo_asset_id: LOGO_ASSET_ID,
      });
      (tx as unknown as Record<string, unknown>).documentBrandAsset = {
        findFirst: vi.fn().mockResolvedValue({
          id: LOGO_ASSET_ID,
          bucket: LOGO_FIXTURE.bucket,
          object_key: LOGO_FIXTURE.key,
          object_generation: LOGO_FIXTURE.generation,
          sha256: LOGO_FIXTURE.sha256,
          detected_mime_type: 'image/png',
          pixel_width: LOGO_FIXTURE.width,
          pixel_height: LOGO_FIXTURE.height,
        }),
      };
    }

    it('returns the draft PDF and stores nothing', async () => {
      const { service, prisma, tx, renderer, storage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());

      const pdf = await service.renderDraftPreview(SCOPE, VERSION_ID);

      expect(pdf).toBe(PDF_BYTES);
      expect(renderer.render).not.toHaveBeenCalled();
      expect(renderer.renderDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          snapshot: expect.objectContaining({
            document: expect.objectContaining({
              estimate_number: 'KV-2026-0005',
              version: 2,
            }),
          }),
        }),
      );
      expect(prisma.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
      expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
      expect(
        tx.workshopEstimateBrandAssetReference.create,
      ).not.toHaveBeenCalled();
      expect(tx.workshopEstimateSequence.upsert).not.toHaveBeenCalled();
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(storage.publishImmutableObject).not.toHaveBeenCalled();
    });

    it('renders placeholders instead of blocking when the customer address is incomplete (AUT-2461)', async () => {
      const { service, prisma, tx, renderer } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());
      const order = laborLineOrder();
      tx.workshopOrder.findFirst.mockResolvedValue({
        ...order,
        customer: {
          ...order.customer,
          address_street: null,
          address_zip: null,
        },
      });

      await service.renderDraftPreview(SCOPE, VERSION_ID);

      const [{ snapshot }] = renderer.renderDraft.mock.calls[0] as [
        { snapshot: unknown },
      ];
      expect(JSON.stringify(snapshot)).toContain('[fehlt]');
      expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['switch on', true, true, { service_advisor: 'Eva Berger' }],
      ['switch off', false, true, {}],
      ['person left', true, false, {}],
    ])(
      'AUT-4906: names the service advisor in the snapshot only when it is printed (%s)',
      async (_case, print_service_advisor, is_active, printed) => {
        const { service, prisma, tx, renderer } = buildService();
        prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());
        tx.workshopOrder.findFirst.mockResolvedValue({
          ...laborLineOrder(),
          service_advisor: { name: 'Eva Berger', is_active },
        });
        tx.site.findFirst.mockResolvedValue({
          legal_entity: { ...readyAtLegalEntity(), print_service_advisor },
        });

        await service.renderDraftPreview(SCOPE, VERSION_ID);

        const [{ snapshot }] = renderer.renderDraft.mock.calls[0] as [
          { snapshot: { order: unknown } },
        ];
        // The key itself is absent otherwise, so the hashes of older versions stay valid.
        expect(snapshot.order).toStrictEqual({
          order_number: 'WO-2026-0007',
          odometer: 98450,
          ...printed,
        });
      },
    );

    it('looks the version and the order up inside the tenant and site scope', async () => {
      const { service, prisma, tx } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());

      await service.renderDraftPreview(SCOPE, VERSION_ID);

      expect(prisma.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: VERSION_ID,
            tenant_id: TENANT_ID,
            estimate: { site_id: SITE_ID },
          },
        }),
      );
      expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: HARNESS_ORDER_ID,
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
          },
        }),
      );
    });

    it('answers 404 for a version outside the scope', async () => {
      const { service, prisma } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(null);

      await expect(
        service.renderDraftPreview(SCOPE, 'other-tenant-version'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses a sent version: its PDF is the frozen archive', async () => {
      const { service, prisma } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(sentRow());

      const error = await service
        .renderDraftPreview(SCOPE, VERSION_ID)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'ESTIMATE_PREVIEW_NOT_DRAFT',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('passes the pinned logo on after the hash check', async () => {
      const { service, prisma, tx, renderer, brandingStorage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());
      withLogo(tx);
      brandingStorage.readGeneration.mockResolvedValue(LOGO_BYTES);

      await service.renderDraftPreview(SCOPE, VERSION_ID);

      expect(renderer.renderDraft).toHaveBeenCalledWith(
        expect.objectContaining({ logoPng: LOGO_BYTES }),
      );
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('refuses a logo whose bytes no longer match the frozen hash', async () => {
      const { service, prisma, tx, brandingStorage } = buildService();
      prisma.workshopEstimateVersion.findFirst.mockResolvedValue(draftRow());
      withLogo(tx);
      brandingStorage.readGeneration.mockResolvedValue(Buffer.from('tampered'));

      const error = await service
        .renderDraftPreview(SCOPE, VERSION_ID)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
      });
    });
  });
});
