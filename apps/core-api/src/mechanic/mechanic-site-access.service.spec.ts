import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';

describe('MechanicSiteAccessService (AUT-2705)', () => {
  const findMany = vi.fn();
  const prisma = { siteMembership: { findMany } };
  const user = vi.fn();
  const service = new MechanicSiteAccessService(
    prisma as never,
    {
      getAuthenticatedUser: user,
    } as never,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    user.mockReturnValue({ userId: 'firebase-1', tenantId: 'tenant-1' });
  });

  it('returns the sites with an active membership of the signed-in user, not only the active site', async () => {
    findMany.mockResolvedValue([{ site_id: 'a' }, { site_id: 'b' }]);

    await expect(service.memberSiteIds()).resolves.toEqual(['a', 'b']);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        is_active: true,
        site: { is_active: true },
        tenantMember: { is_active: true },
        user: { firebaseUid: 'firebase-1' },
      },
      select: { site_id: true },
    });
  });

  it('returns no site (so every task is 404) without an authenticated tenant user', async () => {
    user.mockReturnValue(undefined);

    await expect(service.memberSiteIds()).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});
