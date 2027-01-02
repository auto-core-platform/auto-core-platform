import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { cronJobLockTestStub } from '../scheduler/cron-job-lock.test-helpers.js';

const updateUser =
  vi.fn<(uid: string, properties: { disabled: boolean }) => Promise<void>>();
const getFirebaseAdminAuth = vi.fn(() => ({ updateUser }));

vi.doMock('../auth/firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => getFirebaseAdminAuth(),
}));

const { LandingDemoAccessCleanupService } =
  await import('./landing-demo-access.cleanup.service.js');

describe('LandingDemoAccessCleanupService', () => {
  beforeEach(() => {
    updateUser.mockReset();
    updateUser.mockResolvedValue(undefined);
    getFirebaseAdminAuth.mockClear();
  });

  it('disables Firebase only when no other active memberships remain', async () => {
    const tenantMemberUpdate = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({});
    const tenantMemberCount = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0);
    const deleteMany = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ count: 0 });
    const findMany = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue([
        {
          id: 'm-1',
          tenant_id: 'tenant-1',
          user: { id: 'u-1', firebaseUid: 'fb-1' },
        },
        {
          id: 'm-2',
          tenant_id: 'tenant-1',
          user: { id: 'u-2', firebaseUid: 'fb-2' },
        },
      ]);
    const tenantMemberUpdateMany = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({ count: 1 });
    const $transaction = vi
      .fn<(fn: (tx: unknown) => unknown) => Promise<unknown>>()
      .mockImplementation(async (fn) =>
        fn({
          $executeRaw: vi.fn(),
          tenantMember: {
            findFirst: vi
              .fn<(...args: unknown[]) => Promise<unknown>>()
              .mockResolvedValue(null),
            findUnique: vi
              .fn<(...args: unknown[]) => Promise<unknown>>()
              .mockResolvedValue(null),
            update: tenantMemberUpdate,
            updateMany: tenantMemberUpdateMany,
          },
          tenant: { updateMany: vi.fn() },
        }),
      );

    const systemPrisma = {
      tenantMember: {
        findMany,
        update: tenantMemberUpdate,
        count: tenantMemberCount,
      },
      publicRateLimitCounter: { deleteMany },
      $transaction,
      ...cronJobLockTestStub(),
    } as unknown as SystemPrismaService;

    const service = new LandingDemoAccessCleanupService(systemPrisma);
    await service.deactivateExpiredDemoMemberships();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ is_demo: true }),
      }),
    );
    expect($transaction).toHaveBeenCalledTimes(3);
    expect(tenantMemberUpdate).toHaveBeenCalledTimes(3);
    expect(updateUser).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledWith('fb-2', { disabled: true });
    expect(tenantMemberUpdate).toHaveBeenCalledWith({
      where: { id: 'm-2' },
      data: { demo_cleanup_disabled_at: expect.any(Date) },
    });
  });
});
