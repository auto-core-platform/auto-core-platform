import { Injectable } from '@nestjs/common';
import { Prisma, StockTransferStatus } from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import { lineSku } from './stock-transfer-errors.js';
import { reserveForTransfer } from './stock-transfer-reservation.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { ShipRemainder } from './dto/stock-transfer.dto.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import type { StockTransferCommitService } from './stock-transfer-commit.service.js';
import {
  recordTransferEvent,
  type StockTransferEventPayload,
} from './stock-transfer-events.js';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import type { StockTransferQueryService } from './stock-transfer-query.service.js';
import type { StockTransferWithSitesAndLines } from './stock-transfer-serializer.js';
import type { ShipQuantity } from './stock-transfer-ship-quantities.js';

type TransferLineRow = StockTransferWithSitesAndLines['lines'][number];

interface RestLine {
  line: TransferLineRow;
  rest: Prisma.Decimal;
}

function eventLines(rest: RestLine[]): StockTransferEventPayload['lines'] {
  return rest.map(({ line, rest: quantity }) => ({
    sku: line.catalog_item?.sku ?? null,
    name: line.catalog_item?.name ?? null,
    quantity: quantity.toString(),
  }));
}

/** AUT-3553: what a partial shipment leaves open is shipped later or struck. */
@Injectable()
export class StockTransferRemainderService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly queryService: StockTransferQueryService,
    private readonly commitService: StockTransferCommitService,
    private readonly atpService: AtpService,
  ) {}

  /** Runs in the ship transaction; returns the follow-up transfer when something ships later. */
  async settleRest(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    transfer: StockTransferWithSitesAndLines,
    shipping: ReadonlyMap<string, ShipQuantity>,
  ): Promise<StockTransferWithSitesAndLines | null> {
    const restOf = (mode: ShipRemainder): RestLine[] =>
      transfer.lines.flatMap((line) => {
        const entry = shipping.get(line.id);
        return entry?.rest.gt(0) && entry.remainder === mode
          ? [{ line, rest: entry.rest }]
          : [];
      });
    const dropped = restOf(ShipRemainder.DROP);
    if (dropped.length > 0) {
      await this.record(tx, access, transfer.id, {
        kind: 'REMAINDER_DROPPED',
        lines: eventLines(dropped),
      });
    }
    const later = restOf(ShipRemainder.LATER);
    if (later.length === 0) {
      return null;
    }
    return this.createFollowUp(tx, access, transfer, later);
  }

  /** Already approved: nobody has to request or approve the rest a second time. */
  private async createFollowUp(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    transfer: StockTransferWithSitesAndLines,
    later: RestLine[],
  ): Promise<StockTransferWithSitesAndLines> {
    const created = await tx.stockTransfer.create({
      data: {
        tenant_id: access.tenantId,
        transfer_number: await this.commitService.generateTransferNumber(tx),
        from_site_id: transfer.from_site_id,
        to_site_id: transfer.to_site_id,
        status: StockTransferStatus.APPROVED,
        version: 1,
        requested_by_user_id: transfer.requested_by_user_id,
        approved_by_user_id: transfer.approved_by_user_id,
        note: transfer.note,
        needed_by: transfer.needed_by,
        workshop_order_id: transfer.workshop_order_id,
        lines: {
          create: later.map(({ line, rest }) => ({
            catalog_item_id: line.catalog_item_id,
            requested_qty: rest,
            approved_qty: rest,
          })),
        },
      },
      include: TRANSFER_INCLUDE,
    });
    // AUT-3548: an approved transfer holds its stock. What another transfer already holds is left to it:
    // that must not stop the shipment that is leaving now.
    await reserveForTransfer(
      tx,
      this.atpService,
      {
        tenantId: access.tenantId,
        siteId: transfer.from_site_id,
        transferId: created.id,
      },
      later.map(({ line, rest }) => ({
        catalogItemId: line.catalog_item_id,
        sku: lineSku(line),
        quantity: rest,
        presetLocationId: null,
      })),
      { refuseHeldElsewhere: false },
    );
    const lines = eventLines(later);
    await this.record(tx, access, transfer.id, {
      kind: 'REMAINDER_LATER',
      lines,
      relatedTransfer: { id: created.id, number: created.transfer_number },
    });
    await this.record(tx, access, created.id, {
      kind: 'FOLLOW_UP_OF',
      lines,
      relatedTransfer: { id: transfer.id, number: transfer.transfer_number },
    });
    return this.queryService.loadTransferWithLineBins(
      tx,
      access.tenantId,
      created.id,
      [...access.accessBySite.keys()],
    );
  }

  private record(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    transferId: string,
    event: StockTransferEventPayload,
  ): Promise<void> {
    return recordTransferEvent(
      tx,
      this.tenantContext,
      access,
      transferId,
      event,
    );
  }
}
