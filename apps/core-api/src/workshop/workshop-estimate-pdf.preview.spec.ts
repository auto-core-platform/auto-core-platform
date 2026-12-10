import { ConflictException, NotFoundException } from '@nestjs/common';
import { WorkshopEstimateStatus } from '@prisma/client';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../document-branding/theme-v1.js';
import { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { sha256Hex } from './workshop-estimate.spec.support.js';
import {
  HARNESS_ORDER_ID,
  HARNESS_SITE_ID,
  HARNESS_TENANT_ID,
  HARNESS_VERSION_ID,
  createHarnessTx,
  laborLineOrder,
  readyAtLegalEntity,
} from './workshop-estimate.service.spec.support.js';

const SCOPE = { tenantId: HARNESS_TENANT_ID, siteId: HARNESS_SITE_ID };
const PDF_BYTES = Buffer.from('%PDF-1.4 draft preview fixture');
const LOGO_BYTES = Buffer.from('frozen logo fixture');
const LOGO_ASSET_ID = '3f1c2c9e-3a56-4c7e-9a0e-7d2f6d1b8a11';

function draftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: HARNESS_VERSION_ID,
    version: 2,
    status: WorkshopEstimateStatus.DRAFT,
    estimate: {
      estimate_number: 'KV-2026-0005',
      workshop_order_id: HARNESS_ORDER_ID,
    },
    ...overrides,
  };
}

function buildService() {
  const tx = createHarnessTx();
  tx.workshopOrder.findFirst.mockResolvedValue(laborLineOrder());
  tx.site.findFirst.mockResolvedValue({ legal_entity: readyAtLegalEntity() });
  const prisma = {
    workshopEstimateVersion: {
      findFirst: jest.fn().mockResolvedValue(draftRow()),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
  };
  const renderer = { render: jest.fn().mockResolvedValue(PDF_BYTES) };
  const storage = { publishImmutableObject: jest.fn() };
  const brandingStorage = { readGeneration: jest.fn() };
  const service = new WorkshopEstimatePdfService(
    prisma as never,
    renderer as never,
    storage as never,
    {} as never,
    {} as never,
    brandingStorage as never,
  );
  return { service, prisma, tx, renderer, storage, brandingStorage };
}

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
    findFirst: jest.fn().mockResolvedValue({
      id: LOGO_ASSET_ID,
      bucket: 'brand-assets',
      object_key: 'logos/asset.png',
      object_generation: '17',
      sha256: sha256Hex(LOGO_BYTES),
      detected_mime_type: 'image/png',
      pixel_width: 120,
      pixel_height: 40,
    }),
  };
}

async function readAll(stream: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

describe('WorkshopEstimatePdfService.renderDraftPreview', () => {
  it('renders the draft with the watermark and the live lines, and stores nothing', async () => {
    const { service, prisma, tx, renderer, storage } = buildService();

    const result = await service.renderDraftPreview(SCOPE, HARNESS_VERSION_ID);

    const input = renderer.render.mock.calls[0][0] as {
      draftWatermark: boolean;
      snapshot: {
        document: { estimate_number: string; version: number };
        lines: unknown[];
      };
    };
    expect(input.draftWatermark).toBe(true);
    expect(input.snapshot.document.estimate_number).toBe('KV-2026-0005');
    expect(input.snapshot.document.version).toBe(2);
    expect(input.snapshot.lines.length).toBeGreaterThan(0);
    expect(result.filename).toBe('Kostenvoranschlag-KV-2026-0005-v2-draft.pdf');
    expect(await readAll(result.stream)).toEqual(PDF_BYTES);

    // Status, number, snapshot, archive and logo reference stay untouched; no row locks.
    expect(prisma.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    expect(prisma.workshopEstimateVersion.update).not.toHaveBeenCalled();
    expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
    expect(
      tx.workshopEstimateBrandAssetReference.create,
    ).not.toHaveBeenCalled();
    expect(tx.workshopEstimateSequence.upsert).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(storage.publishImmutableObject).not.toHaveBeenCalled();
  });

  it('looks the version and the order up inside the tenant and site scope', async () => {
    const { service, prisma, tx } = buildService();

    await service.renderDraftPreview(SCOPE, HARNESS_VERSION_ID);

    expect(prisma.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: HARNESS_VERSION_ID,
          tenant_id: HARNESS_TENANT_ID,
          estimate: { site_id: HARNESS_SITE_ID },
        },
      }),
    );
    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: HARNESS_ORDER_ID,
          tenant_id: HARNESS_TENANT_ID,
          site_id: HARNESS_SITE_ID,
        },
      }),
    );
  });

  it('answers 404 for a version outside the scope', async () => {
    const { service, prisma, renderer } = buildService();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(null);

    await expect(
      service.renderDraftPreview(SCOPE, 'other-tenant-version'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it('refuses a sent version: its PDF is the frozen archive', async () => {
    const { service, prisma, renderer } = buildService();
    prisma.workshopEstimateVersion.findFirst.mockResolvedValue(
      draftRow({ status: WorkshopEstimateStatus.SENT }),
    );

    const error = await service
      .renderDraftPreview(SCOPE, HARNESS_VERSION_ID)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'ESTIMATE_PREVIEW_NOT_DRAFT',
    });
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it('passes the pinned logo to the renderer after the hash check', async () => {
    const { service, tx, renderer, brandingStorage } = buildService();
    withLogo(tx);
    brandingStorage.readGeneration.mockResolvedValue(LOGO_BYTES);

    await service.renderDraftPreview(SCOPE, HARNESS_VERSION_ID);

    expect(renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({ logoPng: LOGO_BYTES, draftWatermark: true }),
    );
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses a logo whose bytes no longer match the frozen hash', async () => {
    const { service, tx, renderer, brandingStorage } = buildService();
    withLogo(tx);
    brandingStorage.readGeneration.mockResolvedValue(Buffer.from('tampered'));

    await expect(
      service.renderDraftPreview(SCOPE, HARNESS_VERSION_ID),
    ).rejects.toBeDefined();
    expect(renderer.render).not.toHaveBeenCalled();
  });
});
