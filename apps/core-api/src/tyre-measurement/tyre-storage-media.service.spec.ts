import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import sharp from 'sharp';
import { TyreStorageMediaService } from './tyre-storage-media.service.js';
import { captureTyreWheel } from './tyre-measurement-capture.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';
const PHOTO_ID = '83200000-0000-4000-8000-000000000031';

function build(role: string) {
  const prisma = {
    tyreStorageMedia: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi
        .fn()
        .mockImplementation(({ data }: { data: object }) =>
          Promise.resolve({ ...data, mime_type: 'image/jpeg' }),
        ),
    },
  };
  const storage = {
    uploadTyreStoragePhoto: vi.fn().mockResolvedValue({
      storageBucket: 'bucket',
      storageKey: `tenants/${TENANT}/tyre-storage/x.jpg`,
    }),
    generateSignedReadUrl: vi.fn().mockResolvedValue('https://signed.test/p'),
    deleteObjectIfExists: vi.fn().mockResolvedValue(undefined),
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ role, userId: 'user-1' }),
    getTenantId: () => Promise.resolve(TENANT),
  };
  const siteContext = { getSiteId: () => Promise.resolve(SITE) };
  const service = new TyreStorageMediaService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    storage as never,
  );
  return { service, prisma, storage };
}

async function png(): Promise<Express.Multer.File> {
  const buffer = await sharp({
    create: { width: 4, height: 4, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer();
  return {
    buffer,
    size: buffer.length,
    mimetype: 'image/png',
  } as Express.Multer.File;
}

describe('TyreStorageMediaService', () => {
  it('stores the photo under the active tenant and site without a work order', async () => {
    const { service, prisma, storage } = build('SALES');
    const result = await service.upload({
      file: await png(),
      clientUploadId: PHOTO_ID,
    });
    expect(result.created).toBe(true);
    expect(result.item).toMatchObject({
      id: PHOTO_ID,
      preview_url: 'https://signed.test/p',
    });
    expect(storage.uploadTyreStoragePhoto).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, mimeType: 'image/jpeg' }),
    );
    expect(prisma.tyreStorageMedia.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          id: PHOTO_ID,
          tenant_id: TENANT,
          site_id: SITE,
          uploaded_by_user_id: 'user-1',
        }),
      }),
    );
  });

  it('is idempotent for a repeated client upload id and rejects reuse from another site', async () => {
    const { service, prisma, storage } = build('ADMIN');
    const row = {
      id: PHOTO_ID,
      tenant_id: TENANT,
      site_id: SITE,
      mime_type: 'image/jpeg',
      size_bytes: 10,
      storage_bucket: 'bucket',
      storage_key: 'k',
    };
    prisma.tyreStorageMedia.findFirst.mockResolvedValue(row);
    const again = await service.upload({
      file: await png(),
      clientUploadId: PHOTO_ID,
    });
    expect(again.created).toBe(false);
    expect(storage.uploadTyreStoragePhoto).not.toHaveBeenCalled();

    prisma.tyreStorageMedia.findFirst.mockResolvedValue({
      ...row,
      site_id: 'other-site',
    });
    await expect(
      service.upload({ file: await png(), clientUploadId: PHOTO_ID }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('removes the stored object when saving the row fails', async () => {
    const { service, prisma, storage } = build('ADMIN');
    prisma.tyreStorageMedia.create.mockRejectedValue(new Error('db down'));
    await expect(
      service.upload({ file: await png(), clientUploadId: PHOTO_ID }),
    ).rejects.toThrow('db down');
    expect(storage.deleteObjectIfExists).toHaveBeenCalledWith(
      'bucket',
      expect.any(String),
    );
  });

  it('lists only photos of the set within tenant and site; TECH may read but not upload', async () => {
    const { service, prisma } = build('TECH');
    await service.listForSet('set-1');
    expect(prisma.tyreStorageMedia.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT,
          site_id: SITE,
          wheel_readings: {
            some: expect.objectContaining({
              measurement: { tenant_id: TENANT, tyre_set_id: 'set-1' },
            }),
          },
        }),
      }),
    );
    await expect(
      service.upload({ file: await png(), clientUploadId: PHOTO_ID }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects every access for roles without tyre storage rights', async () => {
    const { service } = build('ACCOUNTING');
    await expect(service.listForSet('set-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.upload({ file: await png(), clientUploadId: PHOTO_ID }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('captureTyreWheel media source', () => {
  const wheel = {
    position: 'FL',
    treadMiddleMm: 5,
    season: 'SUMMER',
    mediaId: PHOTO_ID,
  } as never;
  const context = {
    country: 'AT',
    weightClass: 'UP_TO_3500_KG',
    asOf: new Date('2026-06-01T00:00:00Z'),
  } as never;

  it('links counter photos to storage media and work-order photos to workshop media', () => {
    expect(captureTyreWheel(wheel, context, 'storage')).toMatchObject({
      media_id: null,
      storage_media_id: PHOTO_ID,
    });
    expect(captureTyreWheel(wheel, context)).toMatchObject({
      media_id: PHOTO_ID,
      storage_media_id: null,
    });
  });
});
