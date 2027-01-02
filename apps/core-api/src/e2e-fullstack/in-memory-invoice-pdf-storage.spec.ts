import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FROZEN_LOGO_FIXTURE_PNG } from './frozen-logo-fixture.js';
import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import {
  BUNDLED_DEMO_BRANDING_BUCKET,
  BUNDLED_DEMO_LOGO_GENERATION,
  BUNDLED_DEMO_LOGO_OBJECT_KEY,
  DocumentBrandingAssetStorage,
} from '../document-branding/document-branding-asset-storage.js';
import { seedDemoWorkshopDocumentBranding } from '../prisma/fixtures/demo-legal-entity-branding.fixture.js';
import { installInMemoryInvoicePdfStorage } from './in-memory-invoice-pdf-storage.js';

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

describe('installInMemoryInvoicePdfStorage branding reads', () => {
  let brandingStorage: DocumentBrandingAssetStorage;

  beforeEach(() => {
    brandingStorage = new DocumentBrandingAssetStorage();
    const service = { renderer: {}, storage: {}, brandingStorage };
    installInMemoryInvoicePdfStorage({
      select: () => ({ get: () => service }),
    } as unknown as INestApplication);
  });

  it('serves the bundled demo logo with the hash the UI-Audit seed freezes', async () => {
    let seededSha256 = '';
    const prisma: any = {
      documentBrandAsset: {
        create: vi.fn(({ data }) => {
          seededSha256 = data.sha256;
          return Promise.resolve({
            id: '11111111-1111-4111-8111-111111111111',
            ...data,
          });
        }),
      },
      documentBrandProfile: {
        upsert: vi.fn(({ create }) => Promise.resolve(create)),
      },
    };
    await seedDemoWorkshopDocumentBranding(prisma, 'tenant-1', 'le-1');

    const bytes = await brandingStorage.readGeneration(
      BUNDLED_DEMO_BRANDING_BUCKET,
      BUNDLED_DEMO_LOGO_OBJECT_KEY,
      BUNDLED_DEMO_LOGO_GENERATION,
    );

    expect(seededSha256).toHaveLength(64);
    expect(sha256(bytes)).toBe(seededSha256);
  });

  it('returns the fixture bytes for test buckets', async () => {
    const bytes = await brandingStorage.readGeneration('test-bucket', 'k', '1');

    expect(bytes).toEqual(FROZEN_LOGO_FIXTURE_PNG);
  });
});
