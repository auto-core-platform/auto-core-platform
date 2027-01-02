import { describe, expect, it, vi } from 'vitest';
import { findSettingsSite } from './settings-site.js';

type SiteArgs = { where: { id?: string } };

function client(activeSiteIds: string[], employeeSiteId: string | null) {
  const findSite = vi.fn().mockImplementation(({ where }: SiteArgs) => {
    if (where.id === undefined) return Promise.resolve({ id: 'default' });
    return Promise.resolve(
      activeSiteIds.includes(where.id) ? { id: where.id } : null,
    );
  });
  const findSchedule = vi.fn().mockResolvedValue({ site_id: employeeSiteId });
  return {
    findSite,
    findSchedule,
    client: {
      site: { findFirst: findSite },
      employeeWorkSchedule: { findFirst: findSchedule },
    },
  };
}

describe('findSettingsSite (AUT-4345)', () => {
  it('reads from the employee site before the user site', async () => {
    const { client: db } = client(['graz', 'linz'], 'graz');

    await expect(
      findSettingsSite(db, 'tenant-1', { employeeId: 'e1', siteId: 'linz' }),
    ).resolves.toEqual({ id: 'graz' });
  });

  it('reads from the user site when the employee has none', async () => {
    const { client: db } = client(['linz'], null);

    await expect(
      findSettingsSite(db, 'tenant-1', { employeeId: 'e1', siteId: 'linz' }),
    ).resolves.toEqual({ id: 'linz' });
  });

  it('falls back to the marked default site, never to a fixed code', async () => {
    const { client: db, findSite } = client([], 'closed-site');

    await expect(
      findSettingsSite(db, 'tenant-1', { employeeId: 'e1', siteId: null }),
    ).resolves.toEqual({ id: 'default' });
    expect(findSite).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', is_active: true },
        orderBy: [{ is_default: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('does not look up a schedule without an employee', async () => {
    const { client: db, findSchedule } = client([], null);

    await findSettingsSite(db, 'tenant-1');

    expect(findSchedule).not.toHaveBeenCalled();
  });
});
