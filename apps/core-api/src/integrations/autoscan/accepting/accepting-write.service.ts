import { Injectable } from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import { NotFoundError } from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { CatalogItemDefaultLocationService } from '../../../inventory/catalog-item-default-location.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  PurchaseReceiptService,
  type PostedReceiptRow,
} from '../../../purchase/purchase-receipt.service.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import { ScannerWriteService } from '../scanner-write.service.js';
import { ScannerReceiptReversalService } from './scanner-receipt-reversal.service.js';
import { addReceived, receivingBinFor } from '../storing/putaway-line.js';
import { acceptingRefusal } from './accepting-errors.js';
import {
  ScannerAcceptingReadService,
  type ResolvedAcceptance,
} from './accepting-read.service.js';

export type AcceptRequest = {
  /** The contract operation, part of the write's fingerprint. */
  operation: string;
  order: ResolvedAcceptance;
  /** The line the scanner names (`ArticleAcceptingLineItemId`), or null when it names an article. */
  lineId: string | null;
  articleNumber: string | undefined;
  /** `ArticleAcceptingLineItemIds`: the lines the scanner offers for the article. */
  lineIds: readonly string[];
  /** Signed: positive receives, negative is a correction. */
  difference: Prisma.Decimal;
};

export type AcceptActor = {
  userId: string;
  installationRowId: string;
};

/**
 * Write side of article accepting (ADR-0044 section 7). A negative `QuantityDifference` is a receipt reversal
 * (`ScannerReceiptReversalService`). One positive `QuantityDifference` receives that quantity
 * on the purchase order line through `PurchaseReceiptService`, in the article's default bin of the request's
 * site, else the Allgemeiner Lagerplatz of the order's site. A line reserved for a workshop order keeps the receipt's own
 * routing into the job tote. Each receipt is serialised per line, stored as a `ScannerWrite` (duplicate hint) and
 * as a `ScannerReceipt`, in the transaction of the receipt itself.
 */
@Injectable()
export class ScannerAcceptingWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly reader: ScannerAcceptingReadService,
    private readonly receipts: PurchaseReceiptService,
    private readonly defaultLocations: CatalogItemDefaultLocationService,
    private readonly scannerWrites: ScannerWriteService,
    private readonly reversals: ScannerReceiptReversalService,
  ) {}

  /** Receives the difference and returns the id of the line it went to. */
  async accept(
    request: AcceptRequest,
    actor: AcceptActor,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const reverse = request.difference.isNegative();
    const line = await this.pickLine(request, target, reverse);
    const tenantId = await this.tenantContext.getTenantId();
    await this.scannerWrites.record(
      {
        installationRowId: actor.installationRowId,
        userId: actor.userId,
        operation: request.operation,
        catalogItemId: line.catalog_item_id,
        quantity: request.difference,
        purchaseOrderItemId: line.id,
      },
      async (tx) => {
        if (reverse) {
          await this.reversals.reverse(tx, {
            tenantId,
            siteId: target.siteId,
            orderId: request.order.id,
            lineId: line.id,
            quantity: request.difference.abs(),
          });
          return { movementGroupId: null };
        }
        await this.assertWithinOrder(tx, tenantId, line.id, request.difference);
        const locationId = await this.receiptLocation(
          tx,
          tenantId,
          line.id,
          line.catalog_item_id,
          target,
        );
        const { rows } = await this.receipts.receiveItemsInTransaction(
          tx,
          request.order.id,
          [
            {
              itemId: line.id,
              quantity: request.difference.toNumber(),
              locationId,
            },
          ],
          target.warehouseLocationId ??
            (await this.warehouseOf(tx, tenantId, target.siteId, locationId)),
        );
        // A raised job line posts two rows: the job's share and the surplus for stock (AUT-3293).
        const posted = rows.filter((row) => row.poItemId === line.id);
        if (posted.length === 0) {
          throw new NotFoundError('Receipt row not found');
        }
        for (const row of posted) {
          await this.recordScannerRow(tx, {
            tenantId,
            actor,
            target,
            line,
            row,
            receivingBin: row.locationId === locationId,
          });
        }
        return { movementGroupId: null };
      },
    );
    return line.id;
  }

  /** One booked row of a scanned receipt: the put-away line it feeds and the record a reversal reads. */
  private async recordScannerRow(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      actor: AcceptActor;
      target: ScannerSiteTarget;
      line: {
        id: string;
        catalog_item_id: string;
        unit_cost: Prisma.Decimal | null;
      };
      row: PostedReceiptRow;
      receivingBin: boolean;
    },
  ): Promise<void> {
    const { tenantId, actor, target, line, row } = input;
    // Free stock that landed in the receiving bin is still to be put away; a reserved part went to its tote.
    if (target.receivingBinId && input.receivingBin) {
      await addReceived(tx, {
        tenantId,
        siteId: target.siteId,
        purchaseOrderItemId: line.id,
        catalogItemId: line.catalog_item_id,
        receivingBinId: row.locationId,
        quantity: row.quantity,
      });
    }
    await tx.scannerReceipt.create({
      data: {
        tenant_id: tenantId,
        scanner_installation_id: actor.installationRowId,
        user_id: actor.userId,
        purchase_order_item_id: line.id,
        quantity: row.quantity,
        target_location_id: row.locationId,
        unit_cost: line.unit_cost,
        ledger_transaction_id: row.ledgerRowId,
      },
    });
  }

  /** The line a request names: by id, else the first line of the article that still has room (to reverse: that has received units). */
  private async pickLine(
    request: AcceptRequest,
    target: ScannerSiteTarget,
    reverse: boolean,
  ) {
    const candidates = request.lineId
      ? [request.lineId]
      : await this.articleCandidates(request);
    const lines = await this.prisma.purchaseOrderItem.findMany({
      where: {
        id: { in: candidates },
        purchase_order_id: request.order.id,
        purchase_order: { site_id: target.siteId },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        catalog_item_id: true,
        quantity: true,
        quantity_received: true,
        unit_cost: true,
      },
    });
    if (request.lineId && lines.length === 0) {
      throw new NotFoundError('Purchase order line not found');
    }
    // A reversal looks for a line that has something received, a receipt for a line that still has room.
    const fitting = reverse
      ? lines.find((l) => l.quantity_received.gt(0))
      : lines.find((l) => l.quantity.gt(l.quantity_received));
    const line = fitting ?? lines[0];
    if (!line) {
      throw acceptingRefusal('NOT_ON_ORDER');
    }
    return line;
  }

  private async articleCandidates(request: AcceptRequest): Promise<string[]> {
    const number = request.articleNumber?.trim();
    if (!number) {
      throw acceptingRefusal('NOT_ON_ORDER');
    }
    return this.reader.matchingLineIds(
      request.order.id,
      number,
      request.lineIds,
    );
  }

  /** Over-receipt is a type-2 refusal. It reads the totals under the line's lock, so parallel scans add up. */
  private async assertWithinOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lineId: string,
    difference: Prisma.Decimal,
  ): Promise<void> {
    const current = await tx.purchaseOrderItem.findFirst({
      where: { id: lineId, tenant_id: tenantId },
      select: { quantity: true, quantity_received: true },
    });
    if (!current) {
      throw new NotFoundError('Purchase order line not found');
    }
    if (current.quantity_received.add(difference).gt(current.quantity)) {
      throw acceptingRefusal('OVER_RECEIPT');
    }
  }

  /**
   * The bin free stock lands in: the site's receiving bin when it has one (put-away follows), else the article's
   * default bin in the request's warehouse, the site-wide one, or the Allgemeiner Lagerplatz of the order's site. The
   * receipt ignores it for a line reserved for a workshop order.
   */
  private async receiptLocation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lineId: string,
    itemId: string,
    target: ScannerSiteTarget,
  ): Promise<string> {
    if (target.receivingBinId) {
      return receivingBinFor(tx, tenantId, lineId, target.receivingBinId);
    }
    const defaultBin = await this.defaultLocations.lookup(
      { tenantId, siteId: target.siteId, itemId },
      target.warehouseLocationId,
      tx,
    );
    if (defaultBin) {
      return defaultBin;
    }
    const { generalBin } = await this.receipts.resolveWarehouseAndGeneralBin(
      tx,
      tenantId,
      target.siteId,
      target.warehouseLocationId ?? undefined,
    );
    return generalBin.id;
  }

  /**
   * The warehouse root above a bin. A mapping without a warehouse root covers the whole site; the receipt service
   * refuses to guess between several warehouses, but the scanner already resolved the target bin (receiving bin or
   * the article's configured default bin), so that bin's warehouse is the receipt's. Undefined when the bin's root
   * is no warehouse (the receipt then decides as before).
   */
  private async warehouseOf(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    locationId: string,
  ): Promise<string | undefined> {
    const rootId = await this.defaultLocations.resolveWarehouseRootId(
      tx,
      tenantId,
      siteId,
      locationId,
    );
    if (!rootId) return undefined;
    const warehouse = await tx.storageLocation.findFirst({
      where: {
        id: rootId,
        tenant_id: tenantId,
        site_id: siteId,
        type: LocationType.warehouse,
        deletedAt: null,
      },
      select: { id: true },
    });
    return warehouse?.id;
  }
}
