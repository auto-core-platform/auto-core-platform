import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { WorkshopMediaPurpose } from '@prisma/client';
import sharp from 'sharp';
import { WorkshopCheckInMediaService } from './workshop-check-in-media.service.js';

const TENANT_ID = 'tenant-1';
const SITE_ID = 'site-1';
const ORDER_ID = 'order-1';
const CHECK_IN_ID = 'check-in-1';
const EMPLOYEE_ID = 'employee-1';
const UPLOAD_ID = '2f1b9c1e-3c64-4b3b-8f3e-0d1f6f0f6a11';
const STORED = { storageBucket: 'bucket-1', storageKey: 'key-1' };

type MediaRow = {
  id: string;
  purpose: WorkshopMediaPurpose;
  check_in_id: string | null;
  workshop_order_id: string;
  mime_type: string;
  size_bytes: number;
  storage_bucket: string;
  storage_key: string;
};

function mediaRow(overrides: Partial<MediaRow> = {}): MediaRow {
  return {
    id: UPLOAD_ID,
    purpose: WorkshopMediaPurpose.CHECK_IN,
    check_in_id: CHECK_IN_ID,
    workshop_order_id: ORDER_ID,
    mime_type: 'image/jpeg',
    size_bytes: 10,
    storage_bucket: STORED.storageBucket,
    storage_key: STORED.storageKey,
    ...overrides,
  };
}

async function pngBytes(width = 80, height = 40): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
}

async function jpegBytes(): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 48,
      channels: 3,
      background: { r: 10, g: 20, b: 30 },
    },
  })
    .jpeg()
    .toBuffer();
}

function file(
  buffer: Buffer,
  mimetype: string,
  originalname = 'upload',
): Express.Multer.File {
  return {
    buffer,
    mimetype,
    originalname,
    size: buffer.length,
  } as Express.Multer.File;
}

function setup() {
  const tx = {
    workshopCheckIn: {
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workshopMedia: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    employee: {
      findFirst: vi.fn().mockResolvedValue({ id: EMPLOYEE_ID }),
    },
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: CHECK_IN_ID,
        workshop_order_id: ORDER_ID,
        status: 'DRAFT',
        inspection_id: null,
      },
    ]),
  };
  tx.workshopCheckIn.findFirst.mockImplementation(
    (args: { select: Record<string, boolean> }) =>
      Promise.resolve(
        args.select.revision
          ? { revision: 3, status: 'DRAFT' }
          : { status: 'DRAFT' },
      ),
  );

  const prisma = {
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({ id: ORDER_ID }),
    },
    workshopCheckIn: {
      findFirst: vi.fn().mockResolvedValue({ id: CHECK_IN_ID }),
    },
    workshopMedia: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'sm-1' }) },
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue({ userId: 'u-1', email: 'u@x.test', role: 'OWNER' }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue(SITE_ID) };
  const mediaStorage = {
    uploadCheckInPhoto: vi.fn().mockResolvedValue(STORED),
    uploadCheckInSignature: vi.fn().mockResolvedValue(STORED),
    generateSignedReadUrl: vi.fn().mockResolvedValue('https://signed.test/x'),
    deleteObjectIfExists: vi.fn().mockResolvedValue(undefined),
  };

  const service = new WorkshopCheckInMediaService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    mediaStorage as never,
  );
  return { service, prisma, tx, tenantContext, mediaStorage };
}

const baseInput = { clientUploadId: UPLOAD_ID, expectedRevision: 3 };

describe('WorkshopCheckInMediaService', () => {
  describe('list', () => {
    it('lists check-in photos and signatures with preview urls', async () => {
      const { service, prisma } = setup();
      prisma.workshopMedia.findMany.mockResolvedValue([
        mediaRow(),
        mediaRow({
          id: 'sig-1',
          purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
          mime_type: 'image/png',
        }),
      ]);

      const result = await service.list(ORDER_ID);

      expect(prisma.workshopMedia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            check_in_id: CHECK_IN_ID,
            purpose: {
              in: [
                WorkshopMediaPurpose.CHECK_IN,
                WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
              ],
            },
          },
          orderBy: { createdAt: 'asc' },
        }),
      );
      expect(result.data).toEqual([
        {
          id: UPLOAD_ID,
          purpose: 'CHECK_IN',
          mime_type: 'image/jpeg',
          size_bytes: 10,
          preview_url: 'https://signed.test/x',
          processing_status: 'READY',
        },
        {
          id: 'sig-1',
          purpose: 'CHECK_IN_SIGNATURE',
          mime_type: 'image/png',
          size_bytes: 10,
          preview_url: 'https://signed.test/x',
          processing_status: 'READY',
        },
      ]);
    });

    it('returns a null preview url when signing fails', async () => {
      const { service, prisma, mediaStorage } = setup();
      prisma.workshopMedia.findMany.mockResolvedValue([mediaRow()]);
      mediaStorage.generateSignedReadUrl.mockRejectedValue(new Error('sign'));

      const result = await service.list(ORDER_ID);

      expect(result.data[0].preview_url).toBeNull();
    });

    it('throws not found when the order or check-in is missing', async () => {
      const { service, prisma } = setup();
      prisma.workshopOrder.findFirst.mockResolvedValue(null);
      await expect(service.list(ORDER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.workshopOrder.findFirst.mockResolvedValue({ id: ORDER_ID });
      prisma.workshopCheckIn.findFirst.mockResolvedValue(null);
      await expect(service.list(ORDER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('photo upload', () => {
    it('stores one row with the caller attribution and bumps the revision', async () => {
      const { service, tx, mediaStorage } = setup();
      tx.workshopMedia.create.mockResolvedValue(mediaRow());

      const result = await service.upload(ORDER_ID, {
        ...baseInput,
        purpose: 'CHECK_IN',
        file: file(await jpegBytes(), 'image/jpeg', 'front.jpg'),
      });

      expect(mediaStorage.uploadCheckInPhoto).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          orderId: ORDER_ID,
          checkInId: CHECK_IN_ID,
          mimeType: 'image/jpeg',
          filename: 'front.jpg',
        }),
      );
      expect(mediaStorage.uploadCheckInSignature).not.toHaveBeenCalled();
      expect(tx.workshopMedia.create).toHaveBeenCalledTimes(1);
      expect(tx.workshopMedia.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            id: UPLOAD_ID,
            tenant_id: TENANT_ID,
            workshop_order_id: ORDER_ID,
            workshop_task_id: null,
            check_in_id: CHECK_IN_ID,
            uploaded_by_employee_id: EMPLOYEE_ID,
            purpose: WorkshopMediaPurpose.CHECK_IN,
            storage_bucket: STORED.storageBucket,
            storage_key: STORED.storageKey,
            url_strategy: 'SIGNED',
            mime_type: 'image/jpeg',
          }),
        }),
      );
      expect(tx.workshopCheckIn.updateMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          id: CHECK_IN_ID,
          status: 'DRAFT',
          revision: 3,
        },
        data: { revision: 4 },
      });
      expect(tx.workshopMedia.delete).not.toHaveBeenCalled();
      expect(result).toEqual({
        created: true,
        item: {
          id: UPLOAD_ID,
          purpose: 'CHECK_IN',
          mime_type: 'image/jpeg',
          size_bytes: 10,
          preview_url: 'https://signed.test/x',
          processing_status: 'READY',
        },
      });
    });

    it('returns the existing row without storing when the upload id was already used', async () => {
      const { service, prisma, mediaStorage } = setup();
      prisma.workshopMedia.findFirst.mockResolvedValue(mediaRow());

      const result = await service.upload(ORDER_ID, {
        ...baseInput,
        purpose: 'CHECK_IN',
        file: file(await jpegBytes(), 'image/jpeg'),
      });

      expect(result.created).toBe(false);
      expect(result.item.id).toBe(UPLOAD_ID);
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a reused upload id that belongs to different media', async () => {
      const { service, prisma, mediaStorage } = setup();
      prisma.workshopMedia.findFirst.mockResolvedValue(
        mediaRow({ purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE }),
      );

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({ response: { code: 'UPLOAD_ID_REUSED' } });
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
    });
  });

  describe('signature upload', () => {
    it('stores a PNG with purpose CHECK_IN_SIGNATURE and replaces prior signatures', async () => {
      const { service, tx, mediaStorage } = setup();
      const prior = mediaRow({
        id: 'old-sig',
        purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
        mime_type: 'image/png',
        storage_key: 'old-key',
      });
      tx.workshopMedia.findMany.mockResolvedValue([prior]);
      tx.workshopMedia.create.mockResolvedValue(
        mediaRow({
          purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
          mime_type: 'image/png',
        }),
      );

      const result = await service.upload(ORDER_ID, {
        ...baseInput,
        purpose: 'CHECK_IN_SIGNATURE',
        file: file(await pngBytes(), 'image/png', 'sig.png'),
      });

      expect(mediaStorage.uploadCheckInSignature).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          orderId: ORDER_ID,
          checkInId: CHECK_IN_ID,
          filename: 'sig.png',
        }),
      );
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
      expect(tx.workshopMedia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            check_in_id: CHECK_IN_ID,
            purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
            id: { not: UPLOAD_ID },
          },
        }),
      );
      expect(tx.workshopMedia.delete).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID, id: 'old-sig' },
      });
      expect(tx.workshopMedia.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
            mime_type: 'image/png',
          }),
        }),
      );
      // New object kept (referenced), replaced object removed (unreferenced).
      expect(mediaStorage.deleteObjectIfExists).toHaveBeenCalledTimes(2);
      expect(mediaStorage.deleteObjectIfExists).toHaveBeenCalledWith(
        'bucket-1',
        'old-key',
      );
      expect(result.created).toBe(true);
      expect(result.item.purpose).toBe('CHECK_IN_SIGNATURE');
    });

    it('applies the signature limits: PNG only, bounded dimensions', async () => {
      const { service, mediaStorage } = setup();

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN_SIGNATURE',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'CHECK_IN_MEDIA_INVALID',
          message: 'Check-in signature must be a PNG image.',
        },
      });

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN_SIGNATURE',
          file: file(await pngBytes(2049, 10), 'image/png'),
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'CHECK_IN_MEDIA_INVALID',
          message: 'Check-in signature could not be processed.',
        },
      });

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN_SIGNATURE',
          file: file(Buffer.from('not a png'), 'image/png'),
        }),
      ).rejects.toMatchObject({
        response: { code: 'CHECK_IN_MEDIA_INVALID' },
      });
      expect(mediaStorage.uploadCheckInSignature).not.toHaveBeenCalled();
    });
  });

  describe('gating', () => {
    it('rejects invalid requests before touching storage', async () => {
      const { service, prisma, mediaStorage } = setup();
      const jpeg = await jpegBytes();

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: undefined,
        }),
      ).rejects.toMatchObject({
        response: { message: 'Multipart field "file" is required.' },
      });
      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'OTHER',
          file: file(jpeg, 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: {
          message: 'purpose must be CHECK_IN or CHECK_IN_SIGNATURE.',
        },
      });
      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          clientUploadId: '  ',
          purpose: 'CHECK_IN',
          file: file(jpeg, 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: { message: 'client_upload_id is required.' },
      });
      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          clientUploadId: 'not-a-uuid',
          purpose: 'CHECK_IN',
          file: file(jpeg, 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: { message: 'client_upload_id must be a valid UUID.' },
      });
      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(jpeg, 'application/pdf'),
        }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(Buffer.from('not an image'), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'CHECK_IN_MEDIA_INVALID',
          message: 'Check-in photo could not be processed.',
        },
      });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
    });

    it('rejects roles that may not upload and stores nothing', async () => {
      const { service, tenantContext, prisma, mediaStorage } = setup();
      tenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'u-2',
        email: 'tech@x.test',
        role: 'TECH',
      });

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: { code: 'ESTIMATE_ROLE_FORBIDDEN' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
    });

    it('throws not found for a missing order or check-in and stores nothing', async () => {
      const { service, prisma, mediaStorage } = setup();
      const input = {
        ...baseInput,
        purpose: 'CHECK_IN',
        file: file(await jpegBytes(), 'image/jpeg'),
      };

      prisma.workshopOrder.findFirst.mockResolvedValue(null);
      await expect(service.upload(ORDER_ID, input)).rejects.toMatchObject({
        message: 'Workshop order not found',
      });

      prisma.workshopOrder.findFirst.mockResolvedValue({ id: ORDER_ID });
      prisma.workshopCheckIn.findFirst.mockResolvedValue(null);
      await expect(service.upload(ORDER_ID, input)).rejects.toMatchObject({
        message: 'Workshop check-in not found',
      });
      expect(mediaStorage.uploadCheckInPhoto).not.toHaveBeenCalled();
    });

    it('rejects a completed check-in, creates no row and cleans up the stored object', async () => {
      const { service, tx, mediaStorage } = setup();
      tx.workshopCheckIn.findFirst.mockImplementation(() =>
        Promise.resolve({ status: 'COMPLETED', revision: 3 }),
      );

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECK_IN_COMPLETED' } });

      expect(tx.workshopMedia.create).not.toHaveBeenCalled();
      expect(mediaStorage.deleteObjectIfExists).toHaveBeenCalledWith(
        STORED.storageBucket,
        STORED.storageKey,
      );
    });

    it('rejects a stale revision', async () => {
      const { service, tx } = setup();

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          expectedRevision: 2,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECK_IN_CONFLICT' } });
      expect(tx.workshopMedia.create).not.toHaveBeenCalled();
    });

    it('rejects a caller without a linked active employee', async () => {
      const { service, tx } = setup();
      tx.employee.findFirst.mockResolvedValue(null);

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({
        response: { code: 'CHECK_IN_MEDIA_UPLOADER_REQUIRED' },
      });
      expect(tx.workshopMedia.create).not.toHaveBeenCalled();
    });

    it('rejects a check-in that belongs to another order', async () => {
      const { service, tx } = setup();
      tx.$queryRaw.mockResolvedValue([
        {
          id: CHECK_IN_ID,
          workshop_order_id: 'other-order',
          status: 'DRAFT',
          inspection_id: null,
        },
      ]);

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('failure cleanup', () => {
    it('deletes the stored object when the DB write fails', async () => {
      const { service, tx, mediaStorage } = setup();
      const failure = new Error('db down');
      tx.workshopMedia.create.mockRejectedValue(failure);

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toBe(failure);

      expect(mediaStorage.deleteObjectIfExists).toHaveBeenCalledWith(
        STORED.storageBucket,
        STORED.storageKey,
      );
    });

    it('keeps the stored object when another row still references it', async () => {
      const { service, prisma, tx, mediaStorage } = setup();
      tx.workshopMedia.create.mockRejectedValue(new Error('db down'));
      prisma.workshopMedia.findFirst
        .mockResolvedValueOnce(null) // idempotency lookup
        .mockResolvedValueOnce({ id: 'other' }); // cleanup reference check

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toThrow('db down');

      expect(mediaStorage.deleteObjectIfExists).not.toHaveBeenCalled();
    });

    it('returns the raced row without a conflict when the unique insert loses to the same upload', async () => {
      const { service, tx, mediaStorage } = setup();
      const { Prisma } = await import('@prisma/client');
      tx.workshopMedia.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      tx.workshopMedia.findFirst
        .mockResolvedValueOnce(null) // in-tx duplicate check
        .mockResolvedValueOnce(mediaRow()); // raced lookup

      const result = await service.upload(ORDER_ID, {
        ...baseInput,
        purpose: 'CHECK_IN',
        file: file(await jpegBytes(), 'image/jpeg'),
      });

      expect(result.created).toBe(false);
      expect(tx.workshopCheckIn.updateMany).not.toHaveBeenCalled();
      expect(mediaStorage.uploadCheckInPhoto).toHaveBeenCalledTimes(1);
    });

    it('conflicts when the revision update matches no row', async () => {
      const { service, tx } = setup();
      tx.workshopMedia.create.mockResolvedValue(mediaRow());
      tx.workshopCheckIn.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.upload(ORDER_ID, {
          ...baseInput,
          purpose: 'CHECK_IN',
          file: file(await jpegBytes(), 'image/jpeg'),
        }),
      ).rejects.toMatchObject({ response: { code: 'CHECK_IN_CONFLICT' } });
    });
  });
});
