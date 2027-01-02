import { UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { TenantContextService } from './tenant-context.service.js';
import { TenantContextStorage } from './tenant-context.storage.js';
import { runWithExplicitSite } from './explicit-site.storage.js';
import { SiteContextService } from './site-context.service.js';
import type { SystemPrismaService } from '../../prisma/system-prisma.service.js';

const TENANT_ID = 'tenant-1';
const SITE_ID = 'site-1';
const FIREBASE_UID = 'firebase-user-1';

function createContext() {
  const findFirst = jest.fn<(args: unknown) => Promise<unknown>>();
  const systemPrisma = {
    user: { findFirst },
  } as unknown as SystemPrismaService;
  const tenantContext = new TenantContextService();

  return {
    service: new SiteContextService(systemPrisma, tenantContext),
    findFirst,
    tenantContext,
  };
}

function runWithAuthenticatedUser(
  tenantContext: TenantContextService,
  activeSiteId: string | null | undefined,
  callback: () => Promise<void>,
) {
  return TenantContextStorage.run(async () => {
    tenantContext.setAuthenticatedUser({
      userId: FIREBASE_UID,
      email: 'user@example.com',
      tenantId: TENANT_ID,
      role: 'ADMIN',
      activeSiteId,
    });

    await callback();
  });
}

describe('SiteContextService', () => {
  it('returns the session active site after validating current memberships', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue({ active_site_id: SITE_ID });

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      await expect(service.getSiteId()).resolves.toBe(SITE_ID);
    });

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        firebaseUid: FIREBASE_UID,
        active_tenant_id: TENANT_ID,
        active_site_id: SITE_ID,
        memberships: {
          some: {
            tenant_id: TENANT_ID,
            is_active: true,
          },
        },
        siteMemberships: {
          some: {
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            is_active: true,
            site: { is_active: true, legal_entity: { is_active: true } },
          },
        },
      },
      select: { active_site_id: true },
    });
  });

  it('rejects a missing session active site with the established semantic error', async () => {
    const { service, findFirst, tenantContext } = createContext();

    await runWithAuthenticatedUser(tenantContext, null, async () => {
      const error = await service.getSiteId().catch((caught) => caught);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getStatus()).toBe(422);
      expect((error as UnprocessableEntityException).getResponse()).toEqual({
        message: 'An active site is required for this operation.',
        error: 'ACTIVE_SITE_REQUIRED',
      });
    });

    expect(findFirst).not.toHaveBeenCalled();
  });

  it('rejects an inactive site or membership instead of accepting the session id', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue(null);

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      await expect(service.getSiteId()).rejects.toMatchObject({
        status: 422,
      });
    });
  });

  it('does not use a default site when the authenticated session has no site', async () => {
    const originalDefaultSiteId = process.env.DEFAULT_SITE_ID;
    process.env.DEFAULT_SITE_ID = 'default-site';

    try {
      const { service, findFirst, tenantContext } = createContext();

      await runWithAuthenticatedUser(tenantContext, undefined, async () => {
        await expect(service.getSiteId()).rejects.toMatchObject({
          status: 422,
        });
      });

      expect(findFirst).not.toHaveBeenCalled();
    } finally {
      if (originalDefaultSiteId === undefined) {
        delete process.env.DEFAULT_SITE_ID;
      } else {
        process.env.DEFAULT_SITE_ID = originalDefaultSiteId;
      }
    }
  });

  it('findSiteId returns the validated active site', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue({ active_site_id: SITE_ID });

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      await expect(service.findSiteId()).resolves.toBe(SITE_ID);
    });
  });

  it('findSiteId returns null instead of throwing when the session has no site', async () => {
    const { service, findFirst, tenantContext } = createContext();

    await runWithAuthenticatedUser(tenantContext, undefined, async () => {
      await expect(service.findSiteId()).resolves.toBeNull();
    });

    expect(findFirst).not.toHaveBeenCalled();
  });

  it('findSiteId returns null when the session site no longer has a valid membership', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue(null);

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      await expect(service.findSiteId()).resolves.toBeNull();
    });
  });
  it('resolves the explicit site without the session active site and checks its membership', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue({ active_site_id: 'session-site' });

    await runWithAuthenticatedUser(tenantContext, 'session-site', async () => {
      await expect(
        runWithExplicitSite('scanner-site', () => service.getSiteId()),
      ).resolves.toBe('scanner-site');
    });

    const where = (
      findFirst.mock.calls[0]?.[0] as {
        where: Record<string, unknown>;
      }
    ).where;
    expect(where).not.toHaveProperty('active_site_id');
    expect(where.siteMemberships).toEqual({
      some: {
        tenant_id: TENANT_ID,
        site_id: 'scanner-site',
        is_active: true,
        site: { is_active: true, legal_entity: { is_active: true } },
      },
    });
  });

  it('rejects an explicit site without an active membership', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue(null);

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      await expect(
        runWithExplicitSite('scanner-site', () => service.getSiteId()),
      ).rejects.toMatchObject({ status: 422 });
    });
  });

  it('refuses with 403 an active site outside the permitted ones (AUT-4917)', async () => {
    const { service, findFirst, tenantContext } = createContext();
    findFirst.mockResolvedValue({ active_site_id: SITE_ID });

    await runWithAuthenticatedUser(tenantContext, SITE_ID, async () => {
      TenantContextStorage.setPermittedSiteIds(new Set(['site-2']));
      await expect(service.findSiteId()).resolves.toBeNull();
      await expect(service.getSiteId()).rejects.toMatchObject({ status: 403 });
    });
  });
});
