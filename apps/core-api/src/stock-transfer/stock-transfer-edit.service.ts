import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, StockTransferStatus } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { UpdateStockTransferDto } from './dto/stock-transfer.dto.js';
import type { StockTransferAccessService } from './stock-transfer-access.service.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import type { StockTransferCommitService } from './stock-transfer-commit.service.js';
import { diffTransferRequest } from './stock-transfer-edit-diff.js';
import {
  transferChanged,
  transferNotEditable,
} from './stock-transfer-errors.js';
import { recordTransferEvent } from './stock-transfer-events.js';
import { assertNeededByNotPast } from './stock-transfer-needed-by.js';
import { assertStockTransferQtysWithinLimit } from './stock-transfer-quantity.js';
import type { StockTransferQueryService } from './stock-transfer-query.service.js';
import {
  assertRequestedParts,
  assertWorkshopOrderUsable,
} from './stock-transfer-request-validation.js';
import type {
  SerializedStockTransfer,
  StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';
import type { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';

/** AUT-3553: the requester changes a request as long as nobody has approved it. */
@Injectable()
export class StockTransferEditService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly accessService: StockTransferAccessService,
    private readonly queryService: StockTransferQueryService,
    private readonly siteLockService: StockTransferSiteLockService,
    private readonly commitService: StockTransferCommitService,
  ) {}

  async update(
    id: string,
    dto: UpdateStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((l) => l.requestedQty));
    const access = await this.accessService.loadCallerAccess();

    return this.commitService.commitTransfer(access, 'UPDATED', async (tx) => {
      const transfer = await this.load(tx, access, id);
      this.accessService.assertTransferAccess(access, transfer, {});
      this.assertEditable(access, transfer, dto.expectedVersion);
      const sites = await this.siteLockService.lockSitesForTransfer(
        tx,
        access.tenantId,
        transfer,
      );
      const toSite = sites.find((site) => site.id === transfer.to_site_id)!;
      const header = await this.resolveHeader(
        tx,
        access,
        transfer,
        dto,
        toSite,
      );
      const parts = await assertRequestedParts(tx, access.tenantId, dto.lines);

      // Header first: the status and version guard takes the row lock an approval needs too.
      const guarded = await tx.stockTransfer.updateMany({
        where: {
          id,
          tenant_id: access.tenantId,
          status: StockTransferStatus.REQUESTED,
          version: dto.expectedVersion,
        },
        data: { ...header, version: { increment: 1 } },
      });
      if (guarded.count !== 1) {
        throw transferChanged(
          'Transfer changed during editing. Reload and retry.',
        );
      }

      const diff = diffTransferRequest(transfer, dto, header, parts);
      await this.writeLines(tx, access.tenantId, transfer, dto);
      if (diff.lines.length > 0 || diff.changedFields.length > 0) {
        await recordTransferEvent(tx, this.tenantContext, access, id, {
          kind: 'CHANGED',
          ...diff,
        });
      }
      return this.queryService.loadTransferWithLineBins(
        tx,
        access.tenantId,
        id,
        [...access.accessBySite.keys()],
      );
    });
  }

  private load(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    id: string,
  ): Promise<StockTransferWithSitesAndLines> {
    return this.queryService.loadTransferWithLineBins(tx, access.tenantId, id, [
      ...access.accessBySite.keys(),
    ]);
  }

  private assertEditable(
    access: CallerAccess,
    transfer: StockTransferWithSitesAndLines,
    expectedVersion: number,
  ): void {
    if (transfer.requested_by_user_id !== access.userId) {
      throw new ForbiddenException('Only the requester can edit a request.');
    }
    if (transfer.status !== StockTransferStatus.REQUESTED) {
      throw transferNotEditable(
        `Only REQUESTED transfers can be edited (current: ${transfer.status}).`,
      );
    }
    if (transfer.version !== expectedVersion) {
      throw transferChanged(
        `Version conflict: expected ${expectedVersion}, current ${transfer.version}.`,
      );
    }
  }

  /** Header fields after the edit; an omitted field keeps its value. */
  private async resolveHeader(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    transfer: StockTransferWithSitesAndLines,
    dto: UpdateStockTransferDto,
    toSite: { timezone: string | null },
  ) {
    const neededBy = resolveNeededBy(transfer, dto, toSite.timezone);
    const workshopOrderId = pick(
      transfer.workshop_order_id,
      dto.workshopOrderId,
    );
    if (workshopOrderId && workshopOrderId !== transfer.workshop_order_id) {
      await assertWorkshopOrderUsable(
        tx,
        access,
        workshopOrderId,
        transfer.to_site_id,
      );
    }
    return {
      note: pick(transfer.note, dto.note?.trim() ?? dto.note),
      needed_by: neededBy ? new Date(`${neededBy}T00:00:00.000Z`) : null,
      workshop_order_id: workshopOrderId,
    };
  }

  private async writeLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    transfer: StockTransferWithSitesAndLines,
    dto: UpdateStockTransferDto,
  ): Promise<void> {
    const wanted = new Map(
      dto.lines.map((line) => [line.catalogItemId, line.requestedQty]),
    );
    const scope = { tenant_id: tenantId, transfer_id: transfer.id };
    const removed = transfer.lines.filter(
      (line) => !wanted.has(line.catalog_item_id),
    );
    if (removed.length > 0) {
      await tx.stockTransferLine.deleteMany({
        where: { ...scope, id: { in: removed.map((line) => line.id) } },
      });
    }
    for (const line of transfer.lines) {
      const quantity = wanted.get(line.catalog_item_id);
      if (quantity !== undefined && !line.requested_qty.eq(quantity)) {
        await tx.stockTransferLine.updateMany({
          where: { ...scope, id: line.id },
          data: { requested_qty: quantity },
        });
      }
    }
    const existing = new Set(transfer.lines.map((l) => l.catalog_item_id));
    const added = dto.lines.filter((l) => !existing.has(l.catalogItemId));
    if (added.length > 0) {
      await tx.stockTransferLine.createMany({
        data: added.map((line) => ({
          ...scope,
          from_site_id: transfer.from_site_id,
          to_site_id: transfer.to_site_id,
          catalog_item_id: line.catalogItemId,
          requested_qty: line.requestedQty,
        })),
      });
    }
  }
}

/** An omitted field keeps its value; null or empty removes it. */
function pick(
  current: string | null,
  wanted: string | null | undefined,
): string | null {
  return wanted === undefined ? current : wanted || null;
}

function resolveNeededBy(
  transfer: StockTransferWithSitesAndLines,
  dto: UpdateStockTransferDto,
  timezone: string | null,
): string | null {
  const previous = transfer.needed_by?.toISOString().slice(0, 10) ?? null;
  const wanted = pick(previous, dto.neededBy);
  if (wanted !== previous) {
    assertNeededByNotPast(wanted ?? undefined, timezone);
  }
  return wanted;
}
