import { ConflictException, Injectable } from '@nestjs/common';
import {
  Prisma,
  StockTransferCommandAction,
  StockTransferReturnReason,
  StockTransferStatus,
} from '@prisma/client';
import {
  AcceptReturnStockTransferDto,
  AcceptReturnStockTransferLineDto,
  ReturnDisposition,
} from './dto/stock-transfer.dto.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import { StockTransferCommandService } from './stock-transfer-command.service.js';
import { StockTransferCommitService } from './stock-transfer-commit.service.js';
import {
  assertLineQuantityWhole,
  lineSku,
  transferError,
} from './stock-transfer-errors.js';
import { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';
import {
  assertSourceBinsValid,
  assertUniqueLineIds,
} from './stock-transfer-line-validation.helpers.js';
import { StockTransferQueryService } from './stock-transfer-query.service.js';
import { assertStockTransferQtysWithinLimit } from './stock-transfer-quantity.js';
import {
  SerializedStockTransfer,
  StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';
import { allocateReturn } from './stock-transfer-source-bins.js';
import { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';

type TransferLine = StockTransferWithSitesAndLines['lines'][number];
type AcceptedLine = {
  update: AcceptReturnStockTransferLineDto;
  line: TransferLine;
} & ReturnType<typeof allocateReturn>;

/**
 * AUT-3543: the source site confirms that a return arrived and decides where it goes. Until then the goods stay in
 * transit; damaged goods can only go to the blocked location.
 */
@Injectable()
export class StockTransferAcceptReturnService {
  constructor(
    private readonly accessService: StockTransferAccessService,
    private readonly queryService: StockTransferQueryService,
    private readonly siteLockService: StockTransferSiteLockService,
    private readonly ledgerPostingService: StockTransferLedgerPostingService,
    private readonly commandService: StockTransferCommandService,
    private readonly commitService: StockTransferCommitService,
  ) {}

  async acceptReturn(
    id: string,
    dto: AcceptReturnStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((l) => l.acceptQty));
    const access = await this.accessService.loadCallerAccess();
    assertUniqueLineIds(dto.lines.map((line) => line.id));

    const action = StockTransferCommandAction.ACCEPT_RETURN;
    const replayed = await this.commandService.findReplayableCommand(
      access.tenantId,
      id,
      action,
      dto.idempotencyKey,
      dto,
      access,
    );
    if (replayed) {
      return replayed;
    }

    try {
      return await this.commitService.commitTransfer(
        access,
        'UPDATED',
        async (tx) => {
          const transfer = await this.loadShippedTransfer(tx, access, id, dto);
          await this.siteLockService.lockSitesForTransfer(
            tx,
            access.tenantId,
            transfer,
          );
          const accepted = matchAcceptedLines(transfer, dto.lines);
          await assertSourceBinsValid(
            tx,
            access.tenantId,
            transfer.from_site_id,
            accepted.flatMap(({ update }) =>
              update.disposition === ReturnDisposition.RESTOCK
                ? [update.locationId!]
                : [],
            ),
          );
          await this.bookLines(tx, access.tenantId, transfer, accepted, dto);
          return await this.commandService.settleAndStoreCommand(
            tx,
            access.tenantId,
            id,
            [...access.accessBySite.keys()],
            action,
            dto.idempotencyKey,
            dto,
          );
        },
      );
    } catch (error) {
      return await this.commandService.replayOrRethrow(
        error,
        id,
        action,
        dto.idempotencyKey,
        dto,
        access,
      );
    }
  }

  private async loadShippedTransfer(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    id: string,
    dto: AcceptReturnStockTransferDto,
  ) {
    const transfer = await this.queryService.loadTransfer(
      tx,
      access.tenantId,
      id,
      [...access.accessBySite.keys()],
    );
    this.accessService.assertTransferAccess(access, transfer, {
      requireFrom: true,
    });
    if (transfer.status !== StockTransferStatus.SHIPPED) {
      throw new ConflictException(
        `Only SHIPPED transfers can accept a return (current: ${transfer.status}).`,
      );
    }
    if (transfer.version !== dto.expectedVersion) {
      throw new ConflictException(
        `Version conflict: expected ${dto.expectedVersion}, current ${transfer.version}.`,
      );
    }
    return transfer;
  }

  private async bookLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    transfer: StockTransferWithSitesAndLines,
    accepted: AcceptedLine[],
    dto: AcceptReturnStockTransferDto,
  ): Promise<void> {
    const guarded = await tx.stockTransfer.updateMany({
      where: {
        id: transfer.id,
        tenant_id: tenantId,
        status: StockTransferStatus.SHIPPED,
        version: dto.expectedVersion,
      },
      data: { version: { increment: 1 } },
    });
    if (guarded.count !== 1) {
      throw new ConflictException(
        'Transfer changed during return acceptance. Refresh and retry.',
      );
    }

    for (const { update, line, sourceBins } of accepted) {
      const result = await tx.stockTransferLine.updateMany({
        where: {
          tenant_id: tenantId,
          transfer_id: transfer.id,
          id: line.id,
          returning_qty: line.returning_qty,
          returned_qty: line.returned_qty,
        },
        data: {
          returning_qty: { decrement: update.acceptQty },
          returned_qty: { increment: update.acceptQty },
          ...(update.disposition === ReturnDisposition.BLOCKED
            ? { blocked_qty: { increment: update.acceptQty } }
            : {}),
          ...(sourceBins
            ? { source_bins: sourceBins as unknown as Prisma.InputJsonValue }
            : {}),
        },
      });
      if (result.count !== 1) {
        throw new ConflictException(
          `Line ${line.id} changed during return acceptance. Refresh and retry.`,
        );
      }
    }

    const blockedId = accepted.some(
      ({ update }) => update.disposition === ReturnDisposition.BLOCKED,
    )
      ? (
          await this.ledgerPostingService.ensureBlockedLocation(
            tx,
            tenantId,
            transfer.from_site_id,
          )
        ).id
      : null;
    await this.ledgerPostingService.writeSettlementLedgerPairs(tx, tenantId, {
      transfer,
      // A line shipped from several bins carries each bin's own cost.
      movements: accepted.flatMap(({ update, line, parts }) =>
        parts.map((part) => ({
          line: { ...line, source_location_id: part.locationId },
          quantity: part.quantity,
          inLocationId:
            update.disposition === ReturnDisposition.BLOCKED
              ? blockedId!
              : update.locationId!,
        })),
      ),
    });
  }
}

/** Every requested line must belong to the transfer, be announced, and be allowed to go where it is sent. */
function matchAcceptedLines(
  transfer: StockTransferWithSitesAndLines,
  updates: AcceptReturnStockTransferLineDto[],
): AcceptedLine[] {
  const linesById = new Map(transfer.lines.map((line) => [line.id, line]));
  return updates.map((update) => {
    const line = linesById.get(update.id);
    if (!line) {
      throw transferError(
        'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
        `Line ${update.id} does not belong to this transfer.`,
        { lineId: update.id },
      );
    }
    assertAcceptable(transfer.return_reason, line, update);
    return { update, line, ...allocateReturn(line, update.acceptQty) };
  });
}

function assertAcceptable(
  reason: StockTransferReturnReason | null,
  line: TransferLine,
  update: AcceptReturnStockTransferLineDto,
): void {
  assertLineQuantityWhole(line, update.acceptQty);
  const params = { lineId: line.id, sku: lineSku(line) };
  if (line.returning_qty.lt(update.acceptQty)) {
    throw transferError(
      'STOCK_TRANSFER_ACCEPT_EXCEEDS_RETURNING',
      'Accepted quantity exceeds the returned quantity on its way back.',
      { ...params, outstanding: line.returning_qty.toString() },
    );
  }
  if (update.disposition === ReturnDisposition.BLOCKED) {
    return;
  }
  if (reason === StockTransferReturnReason.TRANSPORT_DAMAGE) {
    throw transferError(
      'STOCK_TRANSFER_DAMAGED_MUST_BLOCK',
      'Goods returned as damaged can only be held, not put back into a bin.',
      params,
    );
  }
  if (!update.locationId) {
    throw transferError(
      'STOCK_TRANSFER_ACCEPT_BIN_REQUIRED',
      'Choose the bin the returned goods go into.',
      params,
    );
  }
}
