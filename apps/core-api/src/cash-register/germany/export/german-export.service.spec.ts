import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { SiteContextService } from '../../../site/site-context.service.js';
import { GermanExportService } from './german-export.service.js';

describe('GermanExportService DSFinV-K scope (S25)', () => {
  function setup(authorizedSiteIds: string[]) {
    const findFirstArchive = vi.fn().mockResolvedValue(null);
    const findManyArchive = vi.fn().mockResolvedValue([]);
    const prisma = {
      site: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'site-a' }, { id: 'site-b' }]),
      },
      cashClosing: { findMany: vi.fn().mockResolvedValue([]) },
      germanRegisterArchive: {
        findFirst: findFirstArchive,
        findMany: findManyArchive,
      },
    } as unknown as PrismaService;
    const sites = {
      loadSite: vi.fn().mockResolvedValue({
        tenantId: 'tenant-1',
        site: { id: 'site-a', legal_entity_id: 'le-1' },
      }),
    };
    const actors = { currentUserId: vi.fn().mockResolvedValue('user-1') };
    const archives = { requestPeriod: vi.fn().mockResolvedValue(undefined) };
    const siteContext = {
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(authorizedSiteIds),
    } as unknown as SiteContextService;
    const service = new GermanExportService(
      prisma,
      sites as never,
      actors as never,
      {} as never,
      archives as never,
      siteContext,
    );
    return { service, findFirstArchive, findManyArchive, archives };
  }

  it('hides DSFinV-K files in overview and download when caller covers only one of two active LE sites', async () => {
    const { service, findFirstArchive, findManyArchive } = setup(['site-a']);

    await service.overview('site-a');
    expect(findManyArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          legal_entity_id: 'le-1',
          site_id: 'site-a',
        },
      }),
    );

    await expect(service.download('site-a', 'arch-dsfinvk')).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirstArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          legal_entity_id: 'le-1',
          site_id: 'site-a',
          id: 'arch-dsfinvk',
        }),
      }),
    );
  });

  it('includes DSFinV-K when caller covers every active site of the legal entity', async () => {
    const { service, findManyArchive, archives } = setup(['site-a', 'site-b']);

    await service.overview('site-a');
    expect(findManyArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          legal_entity_id: 'le-1',
          OR: [{ site_id: 'site-a' }, { kind: 'DSFINVK' }],
        }),
      }),
    );

    await service.create('site-a', { from: '2026-12-01', to: '2026-12-02' });
    expect(archives.requestPeriod).toHaveBeenCalledWith(
      'tenant-1',
      'site-a',
      { from: '2026-12-01', to: '2026-12-02' },
      'user-1',
      true,
    );
  });

  it('skips DSFinV-K request in create when caller covers only one site of the legal entity', async () => {
    const { service, archives } = setup(['site-a']);

    await service.create('site-a', { from: '2026-12-01', to: '2026-12-02' });
    expect(archives.requestPeriod).toHaveBeenCalledWith(
      'tenant-1',
      'site-a',
      { from: '2026-12-01', to: '2026-12-02' },
      'user-1',
      false,
    );
  });
});
