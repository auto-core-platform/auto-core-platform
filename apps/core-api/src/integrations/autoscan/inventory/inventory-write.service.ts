import { normalizeLocationCode } from '../../../inventory/location-mutation.helpers.js';
import { ConflictException, Injectable } from '@nestjs/common';
import { InventoryCountStatus, Prisma } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import {
  markCounterFinished,
  recordCountEntry,
} from '../../../inventory-count/inventory-count-entry.js';
import {
  assertNoOverlappingCount,
  lockSiteCounts,
} from '../../../inventory-count/inventory-count-overlap.js';
import {
  invalidCountState,
  transitionInventoryCount,
  type CountAccess,
} from '../../../inventory-count/inventory-count-transitions.js';
import { STOCK_ENABLED_LOCATION_TYPES } from '../../../inventory/ledger.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { loadScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import type { ResolvedCount } from './inventory-read.service.js';

import Decimal = Prisma.Decimal;

const { OPEN, COUNTING } = InventoryCountStatus;

/** The line of a request: by its `Id`, else by article and bin. */
export type CountLineReference = {
  lineId?: string;
  articleNumber?: string;
  storageCode?: string;
};

/**
 * Write side of the inventory acquisition operations (ADR-0044 section 8). The count rules are the web
 * module's (`recordCountEntry`, guarded transitions); this class only finds the count's line and bin. It never
 * completes a count and never posts stock: the scanner only writes entries.
 */
@Injectable()
export class ScannerInventoryWriteService {
  constructor(private readonly prisma: PrismaService) {}

  /** `OPEN → COUNTING` for the first counter; a count that is already `COUNTING` stays as it is. */
  async start(
    count: ResolvedCount,
    tenantId: string,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const access = { tenantId, siteId: target.siteId };
    await this.prisma.$transaction(async (tx) => {
      const current = await this.requireWorking(tx, access, count.id);
      await startCounting(tx, access, current);
    });
  }

  /** The line of an article found in a bin it is not booked in: expected 0, flagged as added on the scanner. */
  async addLine(
    count: ResolvedCount,
    place: { articleNumber: string; storageCode: string },
    tenantId: string,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const access = { tenantId, siteId: target.siteId };
    const { itemId, locationId } = await this.findPlace(place, target);
    return this.prisma.$transaction(async (tx) => {
      await lockSiteCounts(tx, access);
      await this.requireWorking(tx, access, count.id);
      await assertNoOverlappingCount(tx, access, count.id, [
        { catalogItemId: itemId, locationId },
      ]);
      await tx.inventoryCountLine.createMany({
        skipDuplicates: true,
        data: [
          {
            tenant_id: tenantId,
            count_id: count.id,
            site_id: target.siteId,
            catalog_item_id: itemId,
            location_id: locationId,
            expected_qty_snapshot: new Decimal(0),
            added_on_scanner: true,
          },
        ],
      });
      const line = await tx.inventoryCountLine.findFirstOrThrow({
        where: {
          count_id: count.id,
          catalog_item_id: itemId,
          location_id: locationId,
        },
        select: { id: true },
      });
      return line.id;
    });
  }

  /** Appends the absolute count of a line as a new entry; the first entry also starts the count. */
  async writeEntry(
    count: ResolvedCount,
    ref: CountLineReference,
    entry: {
      quantity: Prisma.Decimal;
      userId: string;
      installationId: string | null;
    },
    tenantId: string,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const access = { tenantId, siteId: target.siteId };
    const lineId = await this.findLine(count.id, ref, target);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.requireWorking(tx, access, count.id);
      await startCounting(tx, access, current);
      await recordCountEntry(tx, access, { lineId, ...entry });
    });
    return lineId;
  }

  /** Closes this counter's session: no status change and no posting. */
  async finish(
    count: ResolvedCount,
    userId: string,
    tenantId: string,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const access = { tenantId, siteId: target.siteId };
    await this.prisma.$transaction(async (tx) => {
      const current = await this.requireWorking(tx, access, count.id);
      await markCounterFinished(tx, current, userId);
    });
  }

  private async requireWorking(
    tx: Prisma.TransactionClient,
    access: CountAccess,
    id: string,
  ) {
    const count = await tx.inventoryCount.findFirst({
      where: { id, tenant_id: access.tenantId, site_id: access.siteId },
      select: { id: true, status: true, finished_counter_ids: true },
    });
    if (!count) {
      throw new NotFoundError('Inventory count not found');
    }
    if (count.status !== OPEN && count.status !== COUNTING) {
      throw invalidCountState(count.status);
    }
    return count;
  }

  /** The line a request names inside the count. */
  private async findLine(
    countId: string,
    ref: CountLineReference,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const where: Prisma.InventoryCountLineWhereInput = { count_id: countId };
    if (ref.lineId) {
      where.id = ref.lineId;
    } else if (ref.articleNumber && ref.storageCode) {
      const { itemId, locationId } = await this.findPlace(
        { articleNumber: ref.articleNumber, storageCode: ref.storageCode },
        target,
      );
      where.catalog_item_id = itemId;
      where.location_id = locationId;
    } else {
      throw new NotFoundError('Inventory count line not found');
    }
    const line = await this.prisma.inventoryCountLine.findFirst({
      where,
      select: { id: true },
    });
    if (!line) {
      throw new NotFoundError('Inventory count line not found');
    }
    return line.id;
  }

  /** The article by `sku`, else `ean`, and the stock bin by code, inside the request's site and warehouse. */
  private async findPlace(
    place: { articleNumber: string; storageCode: string },
    target: ScannerSiteTarget,
  ): Promise<{ itemId: string; locationId: string }> {
    const [item, location] = await Promise.all([
      this.prisma.catalogItem.findFirst({
        where: {
          OR: [{ sku: place.articleNumber }, { ean: place.articleNumber }],
        },
        orderBy: { sku: 'asc' },
        select: { id: true },
      }),
      this.prisma.storageLocation.findFirst({
        where: {
          site_id: target.siteId,
          code: normalizeLocationCode(place.storageCode),
          deletedAt: null,
          type: { in: [...STOCK_ENABLED_LOCATION_TYPES] },
        },
        select: { id: true },
      }),
    ]);
    if (!item) {
      throw new NotFoundError('Article not found');
    }
    if (!location) {
      throw new NotFoundError('Storage not found');
    }
    if (target.warehouseLocationId) {
      const scope = await loadScopeIds(
        this.prisma,
        target.siteId,
        target.warehouseLocationId,
      );
      if (!scope.has(location.id)) {
        throw new NotFoundError('Storage not found');
      }
    }
    return { itemId: item.id, locationId: location.id };
  }
}

/**
 * Moves an `OPEN` count to `COUNTING`. When another counter got there first the guarded transition loses
 * cleanly: that is fine as long as the count is `COUNTING` now.
 */
async function startCounting(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  count: { id: string; status: InventoryCountStatus },
): Promise<void> {
  if (count.status !== OPEN) {
    return;
  }
  try {
    await transitionInventoryCount(tx, access, count.id, [OPEN], COUNTING);
  } catch (error) {
    if (!(error instanceof ConflictException)) {
      throw error;
    }
    const now = await tx.inventoryCount.findFirst({
      where: { id: count.id },
      select: { status: true },
    });
    if (now?.status !== COUNTING) {
      throw error;
    }
  }
}
