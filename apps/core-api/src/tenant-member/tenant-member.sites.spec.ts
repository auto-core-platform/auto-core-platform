import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assignInviteSites, replaceMemberSites } from './tenant-member.sites.js';

function makeDb(existing: { site_id: string; is_active: boolean }[] = []) {
  return {
    site: { count: vi.fn().mockResolvedValue(0) },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(existing.map((row, i) => ({ id: `m${i}`, ...row }))),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    user: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };
}

type Db = Parameters<typeof replaceMemberSites>[0];
const input = {
  tenantId: 't1',
  userId: 'u1',
  beforeRemove: vi.fn().mockResolvedValue(undefined),
};

describe('replaceMemberSites', () => {
  it('adds missing sites and removes the others, clearing a removed active site', async () => {
    const db = makeDb([{ site_id: 'a', is_active: true }]);
    db.site.count.mockResolvedValue(1);

    const result = await replaceMemberSites(db as unknown as Db, {
      ...input,
      siteIds: ['b'],
    });

    expect(result).toEqual({ removedSiteIds: ['a'], changed: true });
    expect(db.siteMembership.createMany).toHaveBeenCalledWith({
      data: [{ tenant_id: 't1', user_id: 'u1', site_id: 'b', is_active: true }],
    });
    expect(db.siteMembership.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 't1', user_id: 'u1', site_id: { in: ['a'] } },
    });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'u1',
        active_tenant_id: 't1',
        active_site_id: { in: ['a'] },
      },
      data: { active_site_id: null },
    });
  });

  it('deletes nothing when beforeRemove refuses the removal', async () => {
    const db = makeDb([{ site_id: 'a', is_active: true }]);
    const beforeRemove = vi.fn().mockRejectedValue(new Error('refused'));

    await expect(
      replaceMemberSites(db as unknown as Db, {
        ...input,
        siteIds: [],
        beforeRemove,
      }),
    ).rejects.toThrow('refused');

    expect(beforeRemove).toHaveBeenCalledWith(['a']);
    expect(db.siteMembership.deleteMany).not.toHaveBeenCalled();
  });

  it('reactivates an inactive membership instead of creating a duplicate', async () => {
    const db = makeDb([{ site_id: 'a', is_active: false }]);
    db.site.count.mockResolvedValue(1);

    await replaceMemberSites(db as unknown as Db, { ...input, siteIds: ['a'] });

    expect(db.siteMembership.createMany).not.toHaveBeenCalled();
    expect(db.siteMembership.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 't1', user_id: 'u1', site_id: { in: ['a'] } },
      data: { is_active: true },
    });
  });

  it('keeps a membership at an archived site when it is not being added or removed', async () => {
    const db = makeDb([
      { site_id: 'archived', is_active: true },
      { site_id: 'a', is_active: true },
    ]);
    db.site.count.mockResolvedValue(1);

    const result = await replaceMemberSites(db as unknown as Db, {
      ...input,
      siteIds: ['archived', 'a', 'b'],
    });

    expect(result).toEqual({ removedSiteIds: [], changed: true });
    expect(db.site.count).toHaveBeenCalledWith({
      where: { tenant_id: 't1', id: { in: ['b'] }, is_active: true },
    });
    expect(db.siteMembership.deleteMany).not.toHaveBeenCalled();
  });

  it('reports no change when the set is already current (empty state included)', async () => {
    const db = makeDb([]);
    const result = await replaceMemberSites(db as unknown as Db, {
      ...input,
      siteIds: [],
    });
    expect(result).toEqual({ removedSiteIds: [], changed: false });
    expect(db.siteMembership.createMany).not.toHaveBeenCalled();
  });

  it('rejects a site that is not an active site of the tenant', async () => {
    const db = makeDb([]);
    db.site.count.mockResolvedValue(1);

    await expect(
      replaceMemberSites(db as unknown as Db, {
        ...input,
        siteIds: ['a', 'foreign'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.siteMembership.createMany).not.toHaveBeenCalled();
  });
});

describe('assignInviteSites', () => {
  it('keeps existing memberships and makes the first invited site active when none is set', async () => {
    const db = makeDb([{ site_id: 'old', is_active: true }]);
    db.site.count.mockResolvedValue(2);

    await assignInviteSites(db as unknown as Db, {
      ...input,
      siteIds: ['a', 'b', 'a'],
    });

    expect(db.siteMembership.deleteMany).not.toHaveBeenCalled();
    expect(db.siteMembership.createMany).toHaveBeenCalledWith({
      data: [
        { tenant_id: 't1', user_id: 'u1', site_id: 'a', is_active: true },
        { tenant_id: 't1', user_id: 'u1', site_id: 'b', is_active: true },
      ],
    });
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', active_tenant_id: 't1', active_site_id: null },
      data: { active_site_id: 'a' },
    });
  });

  it('re-inviting a user with a membership at an archived site only validates the invited sites', async () => {
    const db = makeDb([
      { site_id: 'archived', is_active: true },
      { site_id: 'inactive-row', is_active: false },
    ]);
    db.site.count.mockResolvedValue(1);

    await assignInviteSites(db as unknown as Db, { ...input, siteIds: ['a'] });

    expect(db.site.count).toHaveBeenCalledWith({
      where: { tenant_id: 't1', id: { in: ['a'] }, is_active: true },
    });
    expect(db.siteMembership.updateMany).not.toHaveBeenCalled();
    expect(db.siteMembership.deleteMany).not.toHaveBeenCalled();
  });

  it('does nothing without sites', async () => {
    const db = makeDb();
    await assignInviteSites(db as unknown as Db, { ...input, siteIds: [] });
    expect(db.site.count).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
});
