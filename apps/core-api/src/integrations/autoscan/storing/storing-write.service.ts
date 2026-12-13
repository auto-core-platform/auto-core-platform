import { normalizeLocationCode } from '../../../inventory/location-mutation.helpers.js';
import { Injectable } from '@nestjs/common';
import { Prisma, PutawayLineStatus } from '@prisma/client';
import {
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { StockMoveService } from '../../../inventory/stock-move.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { collectScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { ScannerWriteService } from '../scanner-write.service.js';
import { storingRefusal } from './storing-errors.js';
import { putawayScopeOf } from './storing-scope.js';

export type PutAwayItem = {
  /** `PutawayLine.id`. */
  lineId: string;
  storageCode: string;
  quantity: Prisma.Decimal;
};

export type PutAwayActor = { userId: string; installationRowId: string };

type LineRow = {
  id: string;
  catalog_item_id: string;
  receiving_bin_id: string;
  quantity_received: Prisma.Decimal;
  quantity_stored: Prisma.Decimal;
};

/**
 * Write side of article storing (ADR-0044 section 7): moves received stock from the receiving bin to a shelf
 * with `StockMoveService.moveWithinSite` and raises the line's `quantity_stored`. Putting away less than is open
 * is fine, more is refused whatever autoscan's `AllowActualQuantityToBeMoreThanTargetQuantity` says. Every item
 * is serialised per line and stored as a `ScannerWrite`; several items run in one transaction, all or nothing.
 */
@Injectable()
export class ScannerStoringWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly stockMoves: StockMoveService,
    private readonly scannerWrites: ScannerWriteService,
  ) {}

  /** Puts the items away and returns the ids of their lines in request order. */
  async putAway(
    operation: string,
    items: readonly PutAwayItem[],
    actor: PutAwayActor,
    target: ScannerSiteTarget,
    containerId: string | undefined,
  ): Promise<string[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const locations = await this.prisma.storageLocation.findMany({
      where: { site_id: target.siteId, deletedAt: null },
      select: { id: true, parent_id: true },
    });
    const scope = collectScopeIds(locations, target.warehouseLocationId);
    const lineScope = putawayScopeOf(target, locations);
    const resolved = [];
    for (const item of items) {
      const line = await this.line(item.lineId, lineScope, containerId);
      const bin = await this.bin(target.siteId, item.storageCode, scope);
      resolved.push({ item, line, bin });
    }
    await this.scannerWrites.recordAll(
      resolved.map(({ item, line, bin }) => ({
        input: {
          installationRowId: actor.installationRowId,
          userId: actor.userId,
          operation,
          catalogItemId: line.catalog_item_id,
          quantity: item.quantity,
          sourceLocationId: line.receiving_bin_id,
          targetLocationId: bin,
          putawayLineId: line.id,
        },
        write: async (tx: Prisma.TransactionClient) => {
          const moved = await this.store(tx, tenantId, item, bin);
          return { movementGroupId: moved };
        },
      })),
    );
    return resolved.map(({ line }) => line.id);
  }

  /**
   * Moves under the put-away line's lock (all scans of one line wait for each other), after re-reading its totals.
   * Accepting locks the purchase order line instead; a clash with it ends in the guarded update below.
   */
  private async store(
    tx: Prisma.TransactionClient,
    tenantId: string,
    item: PutAwayItem,
    binId: string,
  ): Promise<string> {
    const line = await tx.putawayLine.findFirst({
      where: { id: item.lineId, tenant_id: tenantId },
    });
    if (!line) {
      throw new NotFoundError('Put-away line not found');
    }
    const open = line.quantity_received.sub(line.quantity_stored);
    if (item.quantity.gt(open)) {
      throw storingRefusal('ABOVE_OPEN');
    }
    const moved = await this.stockMoves.moveWithinSite(
      {
        itemId: line.catalog_item_id,
        fromLocationId: line.receiving_bin_id,
        toLocationId: binId,
        quantity: item.quantity,
      },
      tx,
    );
    const stored = line.quantity_stored.add(item.quantity);
    const result = await tx.putawayLine.updateMany({
      where: {
        id: line.id,
        tenant_id: tenantId,
        quantity_received: line.quantity_received,
        quantity_stored: line.quantity_stored,
      },
      data: {
        quantity_stored: stored,
        status: stored.gte(line.quantity_received)
          ? PutawayLineStatus.DONE
          : PutawayLineStatus.OPEN,
      },
    });
    if (result.count === 0) {
      throw new ConflictError('The put-away line changed. Try again.');
    }
    return moved.movementGroupId;
  }

  /** The line a request names, in the request's site and, when given, in the named order. */
  private async line(
    lineId: string,
    lineScope: Prisma.PutawayLineWhereInput,
    containerId: string | undefined,
  ): Promise<LineRow> {
    const line = await this.prisma.putawayLine.findFirst({
      where: {
        id: lineId,
        ...lineScope,
        ...(containerId
          ? { purchase_order_item: { purchase_order_id: containerId } }
          : {}),
      },
      select: {
        id: true,
        catalog_item_id: true,
        receiving_bin_id: true,
        quantity_received: true,
        quantity_stored: true,
      },
    });
    if (!line) {
      throw new NotFoundError('Put-away line not found');
    }
    return line;
  }

  /** A bin (never a staging tote) inside the request's warehouse. */
  private async bin(
    siteId: string,
    code: string,
    scope: Set<string>,
  ): Promise<string> {
    const location = await this.prisma.storageLocation.findFirst({
      where: {
        site_id: siteId,
        code: normalizeLocationCode(code),
        deletedAt: null,
        type: 'bin',
      },
      select: { id: true },
    });
    if (!location || !scope.has(location.id)) {
      throw new NotFoundError('Storage not found');
    }
    return location.id;
  }
}
