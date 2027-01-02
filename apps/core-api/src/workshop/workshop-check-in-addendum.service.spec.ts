import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  largePhoto,
  runWhilePhotosWaitTwice,
} from '../common/media/image-decode-slot.spec.support.js';
import { WorkshopCheckInAddendumService } from './workshop-check-in-addendum.service.js';

type Deps = ConstructorParameters<typeof WorkshopCheckInAddendumService>;

describe('WorkshopCheckInAddendumService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives all photos together one wait limit and removes the stored ones', async () => {
    const insert = vi.fn();
    const storage = {
      uploadCheckInPhoto: vi.fn(async () => ({
        storageBucket: 'bucket',
        storageKey: 'first-photo',
      })),
      deleteObjectIfExists: vi.fn(async () => undefined),
    };
    const service = new WorkshopCheckInAddendumService(
      {
        site: { findFirst: async () => ({ id: 'site-1' }) },
        workshopOrder: {
          findFirst: async () => ({
            status: 'IN_PROGRESS',
            check_in: { id: 'check-in-1', status: 'COMPLETED' },
          }),
        },
        workshopCheckInAddendum: { findFirst: async () => null },
        employee: { findFirst: async () => ({ name: 'Test Person' }) },
        user: {
          findFirst: async () => ({ name: 'Test Person' }),
          findUnique: async () => ({ id: 'user-1' }),
        },
        tenantMember: { findFirst: async () => ({ id: 'tm-1' }) },
        siteMembership: { findFirst: async () => ({ id: 'sm-1' }) },
        $transaction: insert,
      } as unknown as Deps[0],
      {
        getTenantId: async () => 'tenant-1',
        getAuthenticatedUser: () => ({ userId: 'user-1', role: 'OWNER' }),
      } as unknown as Deps[1],
      { getSiteId: async () => 'site-1' } as unknown as Deps[2],
      storage as unknown as Deps[3],
      {} as Deps[4],
    );
    const buffer = await largePhoto();
    const photo = {
      buffer,
      size: buffer.length,
      mimetype: 'image/jpeg',
    } as Express.Multer.File;

    vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    await expect(
      runWhilePhotosWaitTwice(
        () =>
          service.create(
            'order-1',
            {
              id: '11111111-1111-4111-8111-111111111111',
              text: 'Scratch',
              acknowledgement_locale: 'de',
            },
            { photos: [photo, photo] },
          ),
        (ms) => vi.advanceTimersByTime(ms),
      ),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'VEHICLE_PHOTO_BUSY' },
    });

    expect(insert).not.toHaveBeenCalled();
    expect(storage.deleteObjectIfExists).toHaveBeenCalledTimes(1);
    expect(storage.deleteObjectIfExists).toHaveBeenCalledWith(
      'bucket',
      'first-photo',
    );
  }, 30_000);
});
