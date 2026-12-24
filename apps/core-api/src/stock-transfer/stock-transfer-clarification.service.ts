import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  StockTransferCommandAction,
  StockTransferStatus,
} from '@prisma/client';
import type {
  ClarificationStockTransferLineDto,
  FoundStockTransferDto,
  WriteOffStockTransferDto,
} from './dto/stock-transfer.dto.js';
import type { StockTransferAccessService } from './stock-transfer-access.service.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import type { StockTransferCommandService } from './stock-transfer-command.service.js';
import type { StockTransferCommitService } from './stock-transfer-commit.service.js';
import {
  assertLineQuantityWhole,
  lineSku,
  transferError,
} from './stock-transfer-errors.js';
import { assertSourceBinsValid } from './stock-transfer-line-validation.helpers.js';
import type { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';
import { updateTransferLines } from './stock-transfer-line-updates.js';
import { assertStockTransferQtysWithinLimit } from './stock-transfer-quantity.js';
import type { StockTransferQueryService } from './stock-transfer-query.service.js';
import type {
  SerializedStockTransfer,
  StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';
import { allocateReturn } from './stock-transfer-source-bins.js';
import type { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';

type TransferLine = StockTransferWithSitesAndLines['lines'][number];
type Resolution = { line: TransferLine; quantity: number };

interface Outcome {
  action: StockTransferCommandAction;
  data: (
    resolution: Resolution,
  ) => Prisma.StockTransferLineUncheckedUpdateManyInput;
  post: (
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    transfer: StockTransferWithSitesAndLines,
    resolutions: Resolution[],
  ) => Promise<void>;
}

/**
 * AUT-3542: the source site resolves quantities reported as "not arrived". Found goods go back to the source bin,
 * lost goods are written off from the in-transit location. Until then they are available nowhere.
 */
export class StockTransferClarificationService {
  constructor(
    private readonly accessService: StockTransferAccessService,
    private readonly queryService: StockTransferQueryService,
    private readonly siteLockService: StockTransferSiteLockService,
    private readonly ledgerPostingService: StockTransferLedgerPostingService,
    private readonly commandService: StockTransferCommandService,
    private readonly commitService: StockTransferCommitService,
  ) {}

  found(
    id: string,
    dto: FoundStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.resolve(id, dto, {
      action: StockTransferCommandAction.FOUND,
      // A line shipped from several bins goes back to those bins (AUT-3547).
      data: ({ line, quantity }) => {
        const { sourceBins } = allocateReturn(line, quantity);
        return {
          missing_qty: { decrement: quantity },
          returned_qty: { increment: quantity },
          ...(sourceBins
            ? { source_bins: sourceBins as unknown as Prisma.InputJsonValue }
            : {}),
        };
      },
      post: async (tx, access, transfer, resolutions) => {
        const movements = resolutions.flatMap(({ line, quantity }) =>
          allocateReturn(line, quantity).parts.map((part) => ({
            line: { ...line, source_location_id: part.locationId },
            quantity: part.quantity,
            inLocationId: part.locationId,
          })),
        );
        await assertSourceBinsValid(
          tx,
          access.tenantId,
          transfer.from_site_id,
          movements.map((movement) => movement.inLocationId),
        );
        await this.ledgerPostingService.writeSettlementLedgerPairs(
          tx,
          access.tenantId,
          { transfer, movements },
        );
      },
    });
  }

  writeOff(
    id: string,
    dto: WriteOffStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    return this.resolve(id, dto, {
      action: StockTransferCommandAction.WRITE_OFF,
      data: ({ quantity }) => ({
        missing_qty: { decrement: quantity },
        lost_qty: { increment: quantity },
      }),
      post: async (tx, access, transfer, resolutions) => {
        const site = await tx.site.findFirstOrThrow({
          where: { id: transfer.from_site_id, tenant_id: access.tenantId },
          select: { legal_entity_id: true },
        });
        await this.ledgerPostingService.writeLossAdjustments(
          tx,
          access.tenantId,
          {
            transfer,
            legalEntityId: site.legal_entity_id,
            note: dto.note.trim(),
            losses: resolutions,
          },
        );
      },
    });
  }

  private async resolve(
    id: string,
    dto: FoundStockTransferDto,
    outcome: Outcome,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((line) => line.qty));
    const access = await this.accessService.loadCallerAccess();
    const replayed = await this.commandService.findReplayableCommand(
      access.tenantId,
      id,
      outcome.action,
      dto.idempotencyKey,
      dto,
      access,
    );
    if (replayed) {
      return replayed;
    }

    try {
      return await this.commitService.commitTransfer(access, 'UPDATED', (tx) =>
        this.resolveInTransaction(tx, access, id, dto, outcome),
      );
    } catch (error) {
      return await this.commandService.replayOrRethrow(
        error,
        id,
        outcome.action,
        dto.idempotencyKey,
        dto,
        access,
      );
    }
  }

  private async resolveInTransaction(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    id: string,
    dto: FoundStockTransferDto,
    outcome: Outcome,
  ): Promise<StockTransferWithSitesAndLines> {
    const siteIds = [...access.accessBySite.keys()];
    const transfer = await this.queryService.loadTransfer(
      tx,
      access.tenantId,
      id,
      siteIds,
    );
    this.accessService.assertTransferAccess(access, transfer, {
      requireFrom: true,
    });
    if (transfer.status !== StockTransferStatus.SHIPPED) {
      throw new ConflictException(
        `Only SHIPPED transfers have open clarifications (current: ${transfer.status}).`,
      );
    }
    await this.siteLockService.lockSitesForTransfer(
      tx,
      access.tenantId,
      transfer,
    );
    const resolutions = toResolutions(transfer, dto.lines);

    const guarded = await tx.stockTransfer.updateMany({
      where: {
        id,
        tenant_id: access.tenantId,
        status: StockTransferStatus.SHIPPED,
        version: dto.expectedVersion,
      },
      data: { version: { increment: 1 } },
    });
    if (guarded.count !== 1) {
      throw new ConflictException(
        'Transfer changed during the clarification. Refresh and retry.',
      );
    }
    await updateTransferLines(
      tx,
      access.tenantId,
      id,
      resolutions.map((resolution) => ({
        lineId: resolution.line.id,
        guard: {
          missing_qty: resolution.line.missing_qty,
          returned_qty: resolution.line.returned_qty,
        },
        data: outcome.data(resolution),
      })),
      (lineId) =>
        `Line ${lineId} changed during the clarification. Refresh and retry.`,
    );
    await outcome.post(tx, access, transfer, resolutions);

    return this.commandService.settleAndStoreCommand(
      tx,
      access.tenantId,
      id,
      siteIds,
      outcome.action,
      dto.idempotencyKey,
      dto,
    );
  }
}

function toResolutions(
  transfer: StockTransferWithSitesAndLines,
  requested: ClarificationStockTransferLineDto[],
): Resolution[] {
  const linesById = new Map(transfer.lines.map((line) => [line.id, line]));
  return requested.map(({ id, qty }) => {
    const line = linesById.get(id);
    if (!line) {
      throw transferError(
        'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
        `Line ${id} does not belong to this transfer.`,
        { lineId: id },
      );
    }
    assertLineQuantityWhole(line, qty);
    if (line.missing_qty.lt(qty)) {
      throw transferError(
        'STOCK_TRANSFER_CLARIFICATION_EXCEEDS_MISSING',
        'Quantity exceeds the quantity under clarification.',
        {
          lineId: id,
          sku: lineSku(line),
          missing: line.missing_qty.toString(),
        },
      );
    }
    return { line, quantity: qty };
  });
}
