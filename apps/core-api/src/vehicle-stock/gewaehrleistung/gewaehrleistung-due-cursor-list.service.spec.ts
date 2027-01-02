import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { ScopeContextSnapshotService } from '../../auth/scope-context/scope-context-snapshot.service.js';
import type { SiteContextService } from '../../site/site-context.service.js';
import { GewaehrleistungDueCursorListService } from './gewaehrleistung-due-cursor-list.service.js';
import type { GewaehrleistungDueContactService } from './gewaehrleistung-due-contact.service.js';

describe('GewaehrleistungDueCursorListService capped count', () => {
  const findMany = vi.fn();
  const tx = { vehicleSale: { findMany } };
  const scopeContext = {
    read: vi.fn(
      (_header: unknown, _op: unknown, read: (s: unknown) => unknown) =>
        read({ tx, tenantId: 'tenant-a', siteId: 'wien' }),
    ),
  };
  const siteContext = {
    listAuthorizedSiteIds: vi.fn().mockResolvedValue(['wien', 'graz']),
  };
  const service = new GewaehrleistungDueCursorListService(
    scopeContext as unknown as ScopeContextSnapshotService,
    {} as GewaehrleistungDueContactService,
    siteContext as unknown as SiteContextService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
  });

  const siteFilterOf = () =>
    findMany.mock.calls[0][0].where.AND[1] as { site_id: { in: string[] } };

  it('WHEN siteId is ALL THEN the count covers every authorized site, not only the active one', async () => {
    const result = await service.cappedListCount(
      { endsWithinDays: 30, siteId: 'ALL' },
      'header',
    );
    expect(siteFilterOf().site_id).toEqual({ in: ['graz', 'wien'] });
    expect(result).toMatchObject({ count: 2 });
  });

  it('WHEN a non-active authorized site is chosen THEN the count is scoped to it alone', async () => {
    await service.cappedListCount(
      { endsWithinDays: 30, siteId: 'graz' },
      'header',
    );
    expect(siteFilterOf().site_id).toEqual({ in: ['graz'] });
    expect(findMany.mock.calls[0][0].where.AND[0].site_id).toEqual({
      in: ['graz'],
    });
  });

  it('WHEN no siteId is given THEN the active site is counted', async () => {
    await service.cappedListCount({ endsWithinDays: 30 }, 'header');
    expect(siteFilterOf().site_id).toEqual({ in: ['wien'] });
  });

  it('WHEN the site is not authorized THEN 403 and nothing is counted', async () => {
    await expect(
      service.cappedListCount(
        { endsWithinDays: 30, siteId: 'other' },
        'header',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findMany).not.toHaveBeenCalled();
  });
});
