import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { exifHasGpsIfd } from '../../common/media/exif-has-gps-ifd.js';
import {
  fillImageDecodeSlot,
  largePhoto,
} from '../../common/media/image-decode-slot.spec.support.js';
import {
  VEHICLE_MEDIA_STORAGE,
  type VehicleMediaStorage,
} from './vehicle-media.storage.js';
import { VehicleMediaService } from './vehicle-media.service.js';

const gpsFixture = new URL(
  '../../common/media/fixtures/gps-oriented.jpg',
  import.meta.url,
);

const heicFixture = new URL('./fixtures/red-64x48.heic', import.meta.url);

describe('VehicleMediaService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const vehicleId = 'vehicle-1';
  const otherVehicleId = 'vehicle-2';

  let service: VehicleMediaService;
  let prisma: {
    vehicle: { findFirst: jest.Mock };
    user: { findUnique: jest.Mock };
    tenantMember: { findFirst: jest.Mock };
    vehicleMedia: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      aggregate: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
    };
    vehicleListingPhoto: { deleteMany: jest.Mock };
    vehiclePurchase: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let storage: VehicleMediaStorage & {
    storeProcessedObject: jest.Mock;
    deleteObjects: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      vehicle: { findFirst: jest.fn() },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      tenantMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
      },
      vehicleMedia: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        aggregate: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      vehicleListingPhoto: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vehiclePurchase: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (cb) => cb(prisma)),
    };
    storage = {
      resolveBucket: () => 'test-bucket',
      objectPrefix: () => 'prefix/',
      readObject: jest.fn(),
      storeProcessedObject: jest
        .fn()
        .mockImplementation(async (params) => `key/${params.variantName}.jpg`),
      deleteObjects: jest.fn(),
      deleteVehicleMediaPrefix: jest.fn(),
      deleteTenantVehicleMediaPrefix: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        VehicleMediaService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: TenantContextService,
          useValue: {
            getTenantId: async () => tenantId,
            getAuthenticatedUser: () => ({
              userId: 'firebase-user-1',
              email: 'test@test.local',
              tenantId,
              role: 'ADMIN',
            }),
          },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: async () => siteId },
        },
        { provide: VEHICLE_MEDIA_STORAGE, useValue: storage },
      ],
    }).compile();

    service = moduleRef.get(VehicleMediaService);
    prisma.vehicle.findFirst.mockResolvedValue({
      id: vehicleId,
      site_id: siteId,
    });
  });

  it('rejects reorder lists with foreign photo ids', async () => {
    prisma.vehicleMedia.findMany.mockResolvedValue([{ id: 'photo-a' }]);
    await expect(
      service.reorder(vehicleId, ['photo-a', 'photo-b']),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('moves the new cover to the front and keeps it the only cover', async () => {
    prisma.vehicleMedia.findFirst.mockResolvedValue({
      id: 'photo-b',
      vehicle_id: vehicleId,
      site_id: siteId,
      sort_order: 1,
      is_cover: false,
      variant_storage_keys: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.vehicleMedia.findMany.mockResolvedValue([
      { id: 'photo-a' },
      { id: 'photo-b' },
    ]);
    prisma.vehicleMedia.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.setCover(vehicleId, 'photo-b')).resolves.toMatchObject(
      {
        id: 'photo-b',
        isCover: true,
        sortOrder: 0,
      },
    );

    expect(
      prisma.vehicleMedia.updateMany.mock.calls.map(([args]) => args),
    ).toEqual([
      {
        where: { tenant_id: tenantId, vehicle_id: vehicleId, is_cover: true },
        data: { is_cover: false },
      },
      {
        where: { tenant_id: tenantId, vehicle_id: vehicleId, id: 'photo-b' },
        data: { sort_order: 0, is_cover: true },
      },
      {
        where: { tenant_id: tenantId, vehicle_id: vehicleId, id: 'photo-a' },
        data: { sort_order: 1, is_cover: false },
      },
    ]);
  });

  it('strips EXIF when uploading a GPS fixture', async () => {
    const source = await readFile(gpsFixture);
    const before = await sharp(source).metadata();
    expect(exifHasGpsIfd(before.exif!)).toBe(true);

    prisma.vehicleMedia.aggregate.mockResolvedValue({
      _max: { sort_order: 0 },
    });
    prisma.vehicleMedia.count.mockResolvedValue(1);
    prisma.vehicleMedia.create.mockImplementation(async ({ data }) => ({
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const file = {
      buffer: source,
      size: source.byteLength,
    } as Express.Multer.File;

    const dto = await service.upload(vehicleId, file);
    expect(dto.contentType).toBe('image/jpeg');
    expect(storage.storeProcessedObject).toHaveBeenCalled();
    for (const call of storage.storeProcessedObject.mock.calls) {
      const storedBytes = call[0].bytes as Buffer;
      const after = await sharp(storedBytes).metadata();
      expect(after.exif).toBeUndefined();
    }
  });

  it('does not delete the row when object storage delete fails', async () => {
    const row = {
      id: 'photo-1',
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      storage_bucket: 'test-bucket',
      processed_storage_key: 'key/processed.jpg',
      variant_storage_keys: { portal_md: { storage_key: 'key/portal_md.jpg' } },
      is_cover: false,
    };
    prisma.vehicleMedia.findFirst.mockResolvedValue(row);
    storage.deleteObjects.mockRejectedValue(new Error('simulated GCS failure'));

    await expect(service.remove(vehicleId, 'photo-1')).rejects.toThrow(
      'simulated GCS failure',
    );

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.vehicleMedia.delete).not.toHaveBeenCalled();
  });

  it('best-effort deletes uploaded objects when the DB insert fails', async () => {
    const source = await readFile(gpsFixture);
    prisma.vehicleMedia.aggregate.mockResolvedValue({
      _max: { sort_order: 0 },
    });
    prisma.vehicleMedia.count.mockResolvedValue(0);
    prisma.$transaction.mockRejectedValue(new Error('unique cover conflict'));

    const file = {
      buffer: source,
      size: source.byteLength,
    } as Express.Multer.File;

    await expect(service.upload(vehicleId, file)).rejects.toThrow(
      'unique cover conflict',
    );

    expect(storage.deleteObjects).toHaveBeenCalledWith(
      'test-bucket',
      expect.arrayContaining([
        expect.stringMatching(/processed\.jpg$/),
        expect.stringMatching(/portal_md\.jpg$/),
        expect.stringMatching(/thumbnail\.jpg$/),
      ]),
    );
  });

  it('surfaces upload and cleanup failures together when both fail', async () => {
    const source = await readFile(gpsFixture);
    prisma.vehicleMedia.aggregate.mockResolvedValue({
      _max: { sort_order: 0 },
    });
    prisma.vehicleMedia.count.mockResolvedValue(0);
    prisma.$transaction.mockRejectedValue(new Error('unique cover conflict'));
    storage.deleteObjects.mockRejectedValue(new Error('cleanup failed'));

    const file = {
      buffer: source,
      size: source.byteLength,
    } as Express.Multer.File;

    await expect(service.upload(vehicleId, file)).rejects.toMatchObject({
      name: 'AggregateError',
      message: expect.stringContaining('unique cover conflict'),
    });
  });

  it('promotes the next photo to cover inside the delete transaction', async () => {
    const row = {
      id: 'cover-photo',
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      storage_bucket: 'test-bucket',
      processed_storage_key: 'key/processed.jpg',
      variant_storage_keys: {},
      is_cover: true,
    };
    prisma.vehicleMedia.findFirst.mockResolvedValue(row);
    prisma.vehicleMedia.findMany.mockResolvedValue([{ id: 'next-photo' }]);
    prisma.vehicleMedia.updateMany.mockResolvedValue({ count: 1 });
    storage.deleteObjects.mockResolvedValue(undefined);

    await service.remove(vehicleId, 'cover-photo');

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.vehicleMedia.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, id: 'next-photo' },
      data: { sort_order: 0, is_cover: true },
    });
  });

  function uploadOf(buffer: Buffer): Express.Multer.File {
    return { buffer, size: buffer.byteLength } as Express.Multer.File;
  }

  function acceptCreatedRows(): void {
    prisma.vehicleMedia.aggregate.mockResolvedValue({
      _max: { sort_order: null },
    });
    prisma.vehicleMedia.count.mockResolvedValue(0);
    prisma.vehicleMedia.create.mockImplementation(async ({ data }) => ({
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  }

  it('converts an iPhone HEIC upload to JPEG and makes the first photo the cover', async () => {
    acceptCreatedRows();

    const dto = await service.upload(
      vehicleId,
      uploadOf(await readFile(heicFixture)),
    );

    expect(dto).toMatchObject({
      contentType: 'image/jpeg',
      width: 64,
      height: 48,
      isCover: true,
    });
  }, 30_000);

  it('keeps the 503 when other photos are being processed', async () => {
    const photo = await largePhoto();
    const release = fillImageDecodeSlot();
    try {
      await expect(
        service.upload(vehicleId, uploadOf(photo)),
      ).rejects.toMatchObject({
        status: 503,
        response: { code: 'VEHICLE_PHOTO_BUSY' },
      });
    } finally {
      await release();
    }
    expect(storage.storeProcessedObject).not.toHaveBeenCalled();
  });

  it('reports a damaged HEIC file as unreadable', async () => {
    const damaged = (await readFile(heicFixture)).subarray(0, 40);

    await expect(
      service.upload(vehicleId, uploadOf(damaged)),
    ).rejects.toMatchObject({
      response: { code: 'VEHICLE_PHOTO_UNREADABLE' },
    });
    expect(storage.storeProcessedObject).not.toHaveBeenCalled();
  }, 30_000);

  it.each([
    [
      'a damaged JPEG',
      Buffer.from([0xff, 0xd8, 0, 1]),
      'VEHICLE_PHOTO_UNREADABLE',
    ],
    ['a PDF', Buffer.from('%PDF-1.7'), 'VEHICLE_PHOTO_TYPE_UNSUPPORTED'],
  ])('refuses %s with a reason code', async (_label, bytes, code) => {
    await expect(
      service.upload(vehicleId, uploadOf(bytes)),
    ).rejects.toMatchObject({ response: { code } });
  });

  it('accepts a 24 megapixel phone photo', async () => {
    acceptCreatedRows();
    const source = await sharp({
      create: {
        width: 5712,
        height: 4284,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .jpeg()
      .toBuffer();

    const dto = await service.upload(vehicleId, uploadOf(source));

    expect(dto.width).toBe(2048);
  }, 30_000);

  it('serves the thumbnail of a photo scoped to tenant and vehicle', async () => {
    prisma.vehicleMedia.findFirst.mockResolvedValue({
      storage_bucket: 'test-bucket',
      processed_storage_key: 'key/processed.jpg',
      variant_storage_keys: {
        thumbnail: { storage_key: 'key/thumbnail.jpg' },
      },
      content_type: 'image/jpeg',
    });
    jest.mocked(storage.readObject).mockResolvedValue(Buffer.from('jpg'));

    await service.readContent(vehicleId, 'photo-1', 'thumbnail');

    expect(prisma.vehicleMedia.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, vehicle_id: vehicleId, id: 'photo-1' },
    });
    expect(storage.readObject).toHaveBeenCalledWith({
      bucket: 'test-bucket',
      key: 'key/thumbnail.jpg',
    });
  });

  it('returns 404 for the content of an unknown photo', async () => {
    prisma.vehicleMedia.findFirst.mockResolvedValue(null);

    await expect(
      service.readContent(vehicleId, 'missing', 'processed'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('takes a deleted photo out of listings before deleting the row', async () => {
    prisma.vehicleMedia.findFirst.mockResolvedValue({
      id: 'photo-1',
      storage_bucket: 'test-bucket',
      processed_storage_key: 'key/processed.jpg',
      variant_storage_keys: {},
      is_cover: false,
    });
    prisma.vehicleListingPhoto.deleteMany.mockResolvedValue({ count: 1 });

    await service.remove(vehicleId, 'photo-1');

    expect(prisma.vehicleListingPhoto.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, media_id: 'photo-1' },
    });
    expect(
      prisma.vehicleListingPhoto.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(prisma.vehicleMedia.delete.mock.invocationCallOrder[0]);
    expect(prisma.vehiclePurchase.findFirst).toHaveBeenCalled();
  });

  it('returns 404 for photos on another vehicle', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);
    await expect(
      service.remove(otherVehicleId, 'missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
