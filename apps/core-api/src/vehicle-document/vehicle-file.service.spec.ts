import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { VehicleDocumentService } from './vehicle-document.service.js';
import type { VehicleDocumentStorage } from './vehicle-document.storage.js';
import { VehicleFileService } from './vehicle-file.service.js';

describe('VehicleFileService stock-vehicle site isolation (S33)', () => {
  function setup(
    vehicle: { id: string; inventory_role: string; site_id: string | null },
    siteIds: string[],
  ) {
    const documents = {
      list: vi.fn().mockResolvedValue([]),
    } as unknown as VehicleDocumentService;
    const prisma = {
      vehicle: { findFirst: vi.fn().mockResolvedValue(vehicle) },
      workshopMedia: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService;
    const siteContext = {
      listAuthorizedSiteIds: vi.fn().mockResolvedValue(siteIds),
    } as unknown as SiteContextService;
    const service = new VehicleFileService(
      prisma,
      tenantContext,
      siteContext,
      documents,
      {} as VehicleDocumentStorage,
    );
    return { service, documents };
  }

  it('rejects a dealer stock vehicle at an unauthorized site with 404', async () => {
    const { service, documents } = setup(
      { id: 'veh-b', inventory_role: 'USED', site_id: 'site-b' },
      ['site-a'],
    );

    await expect(service.list('veh-b')).rejects.toThrow(NotFoundException);
    expect(documents.list).not.toHaveBeenCalled();
  });

  it('allows a dealer stock vehicle at an authorized site', async () => {
    const { service, documents } = setup(
      { id: 'veh-a', inventory_role: 'NEW', site_id: 'site-a' },
      ['site-a'],
    );

    await expect(service.list('veh-a')).resolves.toEqual({
      documents: [],
      photos: [],
    });
    expect(documents.list).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      vehicleId: 'veh-a',
      siteIds: ['site-a'],
    });
  });

  it('keeps customer vehicles accessible regardless of site_id', async () => {
    const { service, documents } = setup(
      { id: 'veh-c', inventory_role: 'CUSTOMER', site_id: 'site-b' },
      ['site-a'],
    );

    await expect(service.list('veh-c')).resolves.toEqual({
      documents: [],
      photos: [],
    });
    expect(documents.list).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      vehicleId: 'veh-c',
      siteIds: ['site-a'],
    });
  });
});
