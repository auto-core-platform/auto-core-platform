import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  WorkshopMediaUrlStrategy,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { MechanicMediaService } from './mechanic-media.service.js';
import { MAX_IMAGE_BYTES } from './dto/media.dto.js';
import {
  MECHANIC_ID,
  ORDER_ID,
  TASK_ID,
  TENANT_ID,
  mockMediaStorage,
  mockPrisma,
  mockRealtimeService,
  mockTenantContext,
  mockSiteAccess,
} from './mechanic.spec.support.js';

describe('MechanicMediaService', () => {
  let service: MechanicMediaService;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.WORKSHOP_MEDIA_BUCKET = 'workshop-media-bucket';
    service = new MechanicMediaService(
      mockPrisma,
      mockTenantContext,
      mockMediaStorage,
      mockSiteAccess,
    );
    (mockTenantContext.getAuthenticatedUser as jest.Mock).mockReturnValue({
      userId: 'user-1',
      email: 'tech@workshop.at',
      tenantId: TENANT_ID,
      role: 'TECH',
    });
    (mockTenantContext.getTenantId as jest.Mock).mockResolvedValue(TENANT_ID);
  });

  // ─── createMediaUploadPolicy ───────────────────────────────────────────────

  describe('createMediaUploadPolicy()', () => {
    const makeTaskForMedia = (overrides = {}) => ({
      id: TASK_ID,
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_id: MECHANIC_ID,
      workshop_order_id: ORDER_ID,
      workshop_order: {
        site_id: 'site-1',
        mechanic_id: MECHANIC_ID,
        bay_id: null,
      },
      ...overrides,
    });

    it('throws NotFoundException when task not found', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.createMediaUploadPolicy(MECHANIC_ID, TASK_ID, {
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws UnprocessableEntityException when task is DONE', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia({ status: WorkshopTaskStatus.DONE }),
      );

      await expect(
        service.createMediaUploadPolicy(MECHANIC_ID, TASK_ID, {
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('calls mediaStorage.generateUploadPolicy with tenant-scoped params', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia(),
      );
      const expiresAt = new Date(Date.now() + 900_000);
      (mockMediaStorage.generateUploadPolicy as jest.Mock).mockResolvedValue({
        uploadUrl: 'https://storage.googleapis.com/bucket',
        formFields: { key: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg' },
        storageBucket: 'workshop-media',
        storageKey: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg',
        expiresAt,
      });

      const result = await service.createMediaUploadPolicy(
        MECHANIC_ID,
        TASK_ID,
        {
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        },
      );

      expect(mockMediaStorage.generateUploadPolicy).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: TENANT_ID,
          orderId: ORDER_ID,
          taskId: TASK_ID,
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      );
      expect(result.expiresAt).toBe(expiresAt.toISOString());
    });
  });

  describe('saveMediaMetadata()', () => {
    const MEDIA_UUID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
    const MEDIA_BUCKET = 'workshop-media-bucket';
    const validStorageKey = `tenants/${TENANT_ID}/orders/${ORDER_ID}/tasks/${TASK_ID}/${MEDIA_UUID}.jpg`;

    const makeTaskForMedia = (overrides = {}) => ({
      id: TASK_ID,
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      workshop_order_id: ORDER_ID,
      workshop_order: {
        site_id: 'site-1',
        mechanic_id: MECHANIC_ID,
        bay_id: null,
      },
      ...overrides,
    });

    // Note: WORKSHOP_MEDIA_BUCKET is set by the outer beforeEach so the service
    // constructor succeeds; no additional setup is needed here.

    it('throws NotFoundException when task not found', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
          storageKey: validStorageKey,
          storageBucket: MEDIA_BUCKET,
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws UnprocessableEntityException when task is DONE', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia({ status: WorkshopTaskStatus.DONE }),
      );

      await expect(
        service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
          storageKey: validStorageKey,
          storageBucket: MEDIA_BUCKET,
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('throws BadRequestException when storageBucket does not match configured bucket', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia(),
      );

      await expect(
        service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
          storageKey: validStorageKey,
          storageBucket: 'some-other-bucket',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when storageKey does not start with expected tenant prefix', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia(),
      );

      await expect(
        service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
          storageKey: 'arbitrary/path/file.jpg',
          storageBucket: MEDIA_BUCKET,
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      [
        'path traversal',
        `tenants/${TENANT_ID}/orders/${ORDER_ID}/tasks/${TASK_ID}/../../x/${MEDIA_UUID}.jpg`,
      ],
      [
        'non-UUID name',
        `tenants/${TENANT_ID}/orders/${ORDER_ID}/tasks/${TASK_ID}/uuid.jpg`,
      ],
      [
        'nested path',
        `tenants/${TENANT_ID}/orders/${ORDER_ID}/tasks/${TASK_ID}/a/${MEDIA_UUID}.jpg`,
      ],
    ])(
      'rejects a storageKey with %s under the correct prefix',
      async (_label, storageKey) => {
        (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
          makeTaskForMedia(),
        );

        await expect(
          service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
            storageKey,
            storageBucket: MEDIA_BUCKET,
            mimeType: 'image/jpeg',
            sizeBytes: 1024,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPrisma.workshopMedia.create).not.toHaveBeenCalled();
      },
    );

    it.each(['image/heic'] as const)(
      'applies the image size cap to %s',
      async (mimeType) => {
        (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
          makeTaskForMedia(),
        );

        await expect(
          service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
            storageKey: `tenants/${TENANT_ID}/orders/${ORDER_ID}/tasks/${TASK_ID}/${MEDIA_UUID}`,
            storageBucket: MEDIA_BUCKET,
            mimeType,
            sizeBytes: MAX_IMAGE_BYTES + 1,
          }),
        ).rejects.toThrow(BadRequestException);
      },
    );

    it('persists WorkshopMedia without manual realtime emit (extension handles it)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForMedia(),
      );
      const now = new Date();
      (mockPrisma.workshopMedia.create as jest.Mock).mockResolvedValue({
        id: 'media-1',
        workshop_order_id: ORDER_ID,
        workshop_task_id: TASK_ID,
        uploaded_by_employee_id: MECHANIC_ID,
        storage_bucket: MEDIA_BUCKET,
        storage_key: validStorageKey,
        url_strategy: WorkshopMediaUrlStrategy.SIGNED,
        mime_type: 'image/jpeg',
        size_bytes: 102400,
        duration_seconds: null,
        caption: null,
        createdAt: now,
        updatedAt: now,
      });

      const result = await service.saveMediaMetadata(MECHANIC_ID, TASK_ID, {
        storageKey: validStorageKey,
        storageBucket: MEDIA_BUCKET,
        mimeType: 'image/jpeg',
        sizeBytes: 102400,
      });

      expect(mockPrisma.workshopMedia.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            workshop_order_id: ORDER_ID,
            workshop_task_id: TASK_ID,
            uploaded_by_employee_id: MECHANIC_ID,
            url_strategy: WorkshopMediaUrlStrategy.SIGNED,
            mime_type: 'image/jpeg',
            size_bytes: 102400,
          }),
        }),
      );
      expect(result.id).toBe('media-1');
      // The Prisma realtime extension emits the event; service no longer calls manually.
      expect(mockRealtimeService.emitEntityUpdated).not.toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ type: 'WORKSHOP_MEDIA', action: 'CREATED' }),
      );
    });
  });

  // ─── task media (AUT-3208) ─────────────────────────────────────────────────

  describe('listTaskMedia() / removeTaskMedia()', () => {
    const makeTask = (overrides = {}) => ({
      id: TASK_ID,
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_id: MECHANIC_ID,
      workshop_order_id: ORDER_ID,
      workshop_order: {
        site_id: 'site-1',
        mechanic_id: MECHANIC_ID,
        bay_id: null,
        status: WorkshopOrderStatus.IN_PROGRESS,
      },
      ...overrides,
    });
    const row = (id: string) => ({
      id,
      mime_type: 'image/jpeg',
      storage_bucket: 'workshop-media-bucket',
      storage_key: `key/${id}`,
    });
    const sentFinding = (id: string) => ({
      payload_json: { finding: { media: [{ id }] } },
    });
    const task = mockPrisma.workshopTask.findFirst as jest.Mock;
    const findMany = mockPrisma.workshopMedia.findMany as jest.Mock;
    const findFirst = mockPrisma.workshopMedia.findFirst as jest.Mock;
    const remove = mockPrisma.workshopMedia.delete as jest.Mock;
    const proposals = mockPrisma.agentProposal.findMany as jest.Mock;
    const signedUrl = mockMediaStorage.generateSignedReadUrl as jest.Mock;
    const removeObject = mockMediaStorage.deleteObjectIfExists as jest.Mock;

    beforeEach(() => {
      task.mockResolvedValue(makeTask());
      proposals.mockResolvedValue([sentFinding('m-sent')]);
      (mockPrisma.$transaction as jest.Mock).mockImplementation(
        (work: (tx: unknown) => unknown) => work(mockPrisma),
      );
    });

    it('lists every task photo with a read URL and its sent mark, tenant-scoped', async () => {
      findMany.mockResolvedValue([row('m-sent'), row('m-new')]);
      signedUrl
        .mockResolvedValueOnce('https://signed/m-sent')
        .mockRejectedValueOnce(new Error('no signer'));

      await expect(
        service.listTaskMedia(MECHANIC_ID, TASK_ID),
      ).resolves.toEqual([
        {
          id: 'm-sent',
          mimeType: 'image/jpeg',
          url: 'https://signed/m-sent',
          sent: true,
        },
        { id: 'm-new', mimeType: 'image/jpeg', url: null, sent: false },
      ]);
      const [{ where }] = findMany.mock.calls[0] as [
        { where: Record<string, unknown> },
      ];
      expect(where).toMatchObject({
        tenant_id: TENANT_ID,
        workshop_task_id: TASK_ID,
        workshop_order_id: ORDER_ID,
      });
      expect(where).not.toHaveProperty('uploaded_by_employee_id');
    });

    it('returns an empty list for a task without photos', async () => {
      findMany.mockResolvedValue([]);

      await expect(
        service.listTaskMedia(MECHANIC_ID, TASK_ID),
      ).resolves.toEqual([]);
    });

    it('is a 404 for a mechanic the task is not assigned to', async () => {
      await expect(
        service.listTaskMedia('other-mechanic', TASK_ID),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.removeTaskMedia('other-mechanic', TASK_ID, 'm-new'),
      ).rejects.toThrow(NotFoundException);
      expect(remove).not.toHaveBeenCalled();
    });

    it('removes an unsent photo with its storage object', async () => {
      findFirst.mockResolvedValue(row('m-new'));

      await service.removeTaskMedia(MECHANIC_ID, TASK_ID, 'm-new');

      expect(remove).toHaveBeenCalledWith({
        where: { id: 'm-new', tenant_id: TENANT_ID },
      });
      expect(removeObject).toHaveBeenCalledWith(
        'workshop-media-bucket',
        'key/m-new',
      );
    });

    it('keeps a sent photo (409)', async () => {
      findFirst.mockResolvedValue(row('m-sent'));

      await expect(
        service.removeTaskMedia(MECHANIC_ID, TASK_ID, 'm-sent'),
      ).rejects.toThrow(ConflictException);
      expect(remove).not.toHaveBeenCalled();
      expect(removeObject).not.toHaveBeenCalled();
    });

    it('is a 404 for media of another task or tenant', async () => {
      findFirst.mockResolvedValue(null);

      await expect(
        service.removeTaskMedia(MECHANIC_ID, TASK_ID, 'foreign'),
      ).rejects.toThrow(NotFoundException);
      expect(remove).not.toHaveBeenCalled();
    });

    it('does not remove once the order is closed (AUT-3203)', async () => {
      findFirst.mockResolvedValue(row('m-new'));
      task.mockResolvedValue(
        makeTask({
          workshop_order: {
            site_id: 'site-1',
            mechanic_id: MECHANIC_ID,
            bay_id: null,
            status: WorkshopOrderStatus.INVOICED,
          },
        }),
      );

      await expect(
        service.removeTaskMedia(MECHANIC_ID, TASK_ID, 'm-new'),
      ).rejects.toThrow(ConflictException);
      expect(remove).not.toHaveBeenCalled();
    });

    it('does not remove from a finished task', async () => {
      task.mockResolvedValue(makeTask({ status: WorkshopTaskStatus.DONE }));

      await expect(
        service.removeTaskMedia(MECHANIC_ID, TASK_ID, 'm-new'),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(remove).not.toHaveBeenCalled();
    });
  });
});
