import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  pickDefaultLocationId,
  type DefaultLocationRow,
} from './default-location.resolver.js';

type Db = Prisma.TransactionClient | PrismaService;

const MAX_HIERARCHY_DEPTH = 8;

export interface DefaultLocationScope {
  tenantId: string;
  siteId: string;
  itemId: string;
}

/** Default bin of an article per warehouse root or site-wide (ADR-0044 section 6). */
@Injectable()
export class CatalogItemDefaultLocationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  /** Walks the parent chain up to the location without a parent; null when the location does not exist. */
  async resolveWarehouseRootId(
    db: Db,
    tenantId: string,
    siteId: string,
    locationId: string,
  ): Promise<string | null> {
    let currentId: string | null = locationId;
    let lastId: string | null = null;
    for (let depth = 0; currentId && depth < MAX_HIERARCHY_DEPTH; depth += 1) {
      const location: { id: string; parent_id: string | null } | null =
        await db.storageLocation.findFirst({
          where: { tenant_id: tenantId, site_id: siteId, id: currentId },
          select: { id: true, parent_id: true },
        });
      if (!location) return null;
      lastId = location.id;
      currentId = location.parent_id;
    }
    return lastId;
  }

  /** Default bin for the item in this site: the warehouse root's default, then the site-wide one. */
  async lookup(
    scope: DefaultLocationScope,
    warehouseRootId: string | null,
    db: Db = this.prisma,
  ): Promise<string | null> {
    const rows = await db.catalogItemDefaultLocation.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        catalog_item_id: scope.itemId,
      },
      select: { warehouse_root_id: true, location_id: true },
    });
    return this.pickFromRows(scope, rows, warehouseRootId, db);
  }

  /** Site-wide default bin of several articles in one query; articles without one are left out. */
  async lookupSiteWide(
    scope: Omit<DefaultLocationScope, 'itemId'>,
    itemIds: string[],
  ): Promise<Map<string, string>> {
    const rows = await this.prisma.catalogItemDefaultLocation.findMany({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        catalog_item_id: { in: itemIds },
        warehouse_root_id: null,
      },
      select: { catalog_item_id: true, location_id: true },
    });
    return new Map(rows.map((row) => [row.catalog_item_id, row.location_id]));
  }

  private async pickFromRows(
    scope: DefaultLocationScope,
    rows: DefaultLocationRow[],
    warehouseRootId: string | null,
    db: Db,
  ): Promise<string | null> {
    const roots = new Map<string, string | null>();
    for (const row of rows) {
      roots.set(
        row.location_id,
        await this.resolveWarehouseRootId(
          db,
          scope.tenantId,
          scope.siteId,
          row.location_id,
        ),
      );
    }
    return pickDefaultLocationId(rows, warehouseRootId, roots);
  }

  /** Sets (or replaces) the default of the warehouse root the bin belongs to. */
  async setForLocation(
    scope: DefaultLocationScope,
    locationId: string,
    db: Db = this.prisma,
  ): Promise<void> {
    const warehouseRootId = await this.resolveWarehouseRootId(
      db,
      scope.tenantId,
      scope.siteId,
      locationId,
    );
    const existing = await db.catalogItemDefaultLocation.findFirst({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        catalog_item_id: scope.itemId,
        warehouse_root_id: warehouseRootId,
      },
      select: { id: true },
    });
    if (existing) {
      await db.catalogItemDefaultLocation.update({
        where: { id: existing.id },
        data: { location_id: locationId },
      });
      return;
    }
    await db.catalogItemDefaultLocation.create({
      data: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        catalog_item_id: scope.itemId,
        warehouse_root_id: warehouseRootId,
        location_id: locationId,
      },
    });
  }

  /** Request entry point: clears the default of the active site. */
  async clearForActiveSite(
    itemId: string,
    warehouseRootId: string | null,
  ): Promise<void> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    await this.clear({ tenantId, siteId, itemId }, warehouseRootId);
  }

  /**
   * Clears the default of a warehouse root (null: site-wide). Refused while the bin still holds stock of the item.
   */
  async clear(
    scope: DefaultLocationScope,
    warehouseRootId: string | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.catalogItemDefaultLocation.findFirst({
        where: {
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          catalog_item_id: scope.itemId,
          warehouse_root_id: warehouseRootId,
        },
        select: { id: true, location_id: true },
      });
      if (!row) {
        throw new NotFoundException('Default location not found');
      }
      const stock = await tx.inventoryStock.findFirst({
        where: {
          tenant_id: scope.tenantId,
          site_id: scope.siteId,
          catalog_item_id: scope.itemId,
          location_id: row.location_id,
          quantity_on_hand: { gt: 0 },
        },
        select: { id: true },
      });
      if (stock) {
        throw new UnprocessableEntityException({
          code: 'DEFAULT_LOCATION_HOLDS_STOCK',
          message: 'The default bin still holds stock of this item.',
        });
      }
      await tx.catalogItemDefaultLocation.delete({ where: { id: row.id } });
    });
  }
}
