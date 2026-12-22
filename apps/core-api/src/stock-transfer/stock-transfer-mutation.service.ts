import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  StockTransferCommandAction,
  StockTransferReturnReason,
  StockTransferStatus,
} from '@prisma/client';
import type {
  ApproveStockTransferDto,
  ApproveStockTransferLineDto,
  CancelStockTransferDto,
  CreateStockTransferDto,
  ReceiveStockTransferDto,
  RejectStockTransferDto,
  ReturnStockTransferDto,
  ShipStockTransferDto,
} from './dto/stock-transfer.dto.js';
import { assertNeededByNotPast } from './stock-transfer-needed-by.js';
import { assertStockTransferQtysWithinLimit } from './stock-transfer-quantity.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import { StockTransferCommitService } from './stock-transfer-commit.service.js';
import { StockTransferCommandService } from './stock-transfer-command.service.js';
import { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';
import {
  assertDestBinsValid,
  assertShipAvailability,
  assertRequestedBinsOnSite,
  assertSourceBinsValid,
  assertUniqueLineIds,
} from './stock-transfer-line-validation.helpers.js';
import {
  assertLineQuantityWhole,
  lineSku,
  loadLocationCodes,
  transferError,
} from './stock-transfer-errors.js';
import { StockTransferQueryService } from './stock-transfer-query.service.js';
import { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';
import { attachLineBins, attachWorkshopOrders } from './stock-transfer-bins.js';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import { SerializedStockTransfer } from './stock-transfer-serializer.js';

import { assertStockQuantityValid } from '../inventory/stock-quantity-unit.js';
import Decimal = Prisma.Decimal;

@Injectable()
export class StockTransferMutationService {
  constructor(
    private readonly accessService: StockTransferAccessService,
    private readonly queryService: StockTransferQueryService,
    private readonly siteLockService: StockTransferSiteLockService,
    private readonly ledgerPostingService: StockTransferLedgerPostingService,
    private readonly commandService: StockTransferCommandService,
    private readonly commitService: StockTransferCommitService,
  ) {}

  async create(dto: CreateStockTransferDto): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((l) => l.requestedQty));
    const access = await this.accessService.loadCallerAccess();
    if (dto.fromSiteId === dto.toSiteId) {
      throw new UnprocessableEntityException(
        'fromSiteId and toSiteId must differ.',
      );
    }
    const fromAccess = access.accessBySite.has(dto.fromSiteId);
    const toAccess = access.accessBySite.has(dto.toSiteId);
    if (!fromAccess && !toAccess) {
      throw new UnprocessableEntityException(
        'Creating a stock transfer requires an active membership on the from-site or the to-site.',
      );
    }
    if (
      !fromAccess &&
      dto.lines.some((line) => line.sourceLocationId !== undefined)
    ) {
      throw new UnprocessableEntityException(
        'Only callers with from-site membership may suggest a source bin.',
      );
    }

    return this.commitService.commitTransfer(
      access,
      'CREATED',
      async (tx) => {
        const [fromSite, toSite] = await this.siteLockService.lockSites(
          tx,
          access.tenantId,
          [dto.fromSiteId, dto.toSiteId],
        );
        if (fromSite.legal_entity_id !== toSite.legal_entity_id) {
          throw new UnprocessableEntityException(
            'Stock transfers cannot cross legal entities (same-GmbH only).',
          );
        }

        assertNeededByNotPast(dto.neededBy, toSite.timezone);

        if (dto.workshopOrderId) {
          const order = await tx.workshopOrder.findFirst({
            where: {
              tenant_id: access.tenantId,
              id: dto.workshopOrderId,
              OR: [
                { site_id: null },
                { site_id: { in: [...access.accessBySite.keys()] } },
              ],
            },
            select: { id: true },
          });
          if (!order) {
            throw new BadRequestException(
              'The workshop order does not exist in this tenant.',
            );
          }
        }

        const catalogItemIds = [
          ...new Set(dto.lines.map((l) => l.catalogItemId)),
        ];
        const items = await tx.catalogItem.findMany({
          where: { tenant_id: access.tenantId, id: { in: catalogItemIds } },
          select: { id: true, unit: true },
        });
        if (items.length !== catalogItemIds.length) {
          throw new BadRequestException(
            'One or more catalog items do not exist in this tenant.',
          );
        }
        assertTransferLinesWhole(dto.lines, items);

        const sourceLocationIds = [
          ...new Set(
            dto.lines
              .map((line) => line.sourceLocationId)
              .filter((id): id is string => Boolean(id)),
          ),
        ];
        await assertSourceBinsValid(
          tx,
          access.tenantId,
          dto.fromSiteId,
          sourceLocationIds,
        );

        const transferNumber =
          await this.commitService.generateTransferNumber(tx);
        const transfer = await tx.stockTransfer.create({
          data: {
            tenant_id: access.tenantId,
            transfer_number: transferNumber,
            from_site_id: dto.fromSiteId,
            to_site_id: dto.toSiteId,
            status: StockTransferStatus.REQUESTED,
            version: 1,
            requested_by_user_id: access.userId,
            note: dto.note?.trim() || null,
            needed_by: dto.neededBy
              ? new Date(`${dto.neededBy}T00:00:00.000Z`)
              : null,
            workshop_order_id: dto.workshopOrderId ?? null,
            // tenant_id / from_site_id / to_site_id are columns of the composite
            // transfer relation: Prisma fills them from the parent on a nested
            // create and rejects them as unknown arguments (AUT-466).
            lines: {
              create: dto.lines.map((line) => ({
                catalog_item_id: line.catalogItemId,
                requested_qty: line.requestedQty,
                ...(line.sourceLocationId
                  ? { source_location_id: line.sourceLocationId }
                  : {}),
              })),
            },
          },
          include: TRANSFER_INCLUDE,
        });

        await attachLineBins(tx, access.tenantId, [transfer]);
        await attachWorkshopOrders(tx, access.tenantId, [transfer]);
        return transfer;
      },
      'REQUESTED',
    );
  }

  async approve(
    id: string,
    dto: ApproveStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(
      dto.lines?.map((l) => l.approvedQty) ?? [],
    );
    const access = await this.accessService.loadCallerAccess();
    assertUniqueLineIds(dto.lines?.map((line) => line.id) ?? []);

    return this.commitService.commitTransfer(
      access,
      'UPDATED',
      async (tx) => {
        const transfer = await this.loadTransfer(tx, access, id);
        this.accessService.assertTransferAccess(access, transfer, {
          requireFrom: true,
          requireAdmin: true,
        });
        if (transfer.status !== StockTransferStatus.REQUESTED) {
          throw new ConflictException(
            `Only REQUESTED transfers can be approved (current: ${transfer.status}).`,
          );
        }
        this.assertExpectedVersion(transfer, dto.expectedVersion);
        await this.siteLockService.lockSitesForTransfer(
          tx,
          access.tenantId,
          transfer,
        );

        const linesById = new Map(
          transfer.lines.map((line) => [line.id, line]),
        );
        const updates: ApproveStockTransferLineDto[] =
          dto.lines === undefined
            ? transfer.lines.map((line) => ({ id: line.id }))
            : dto.lines;

        const sourceLocationIds = [
          ...new Set(
            updates
              .map((update) => update.sourceLocationId)
              .filter((value): value is string => Boolean(value)),
          ),
        ];
        await assertSourceBinsValid(
          tx,
          access.tenantId,
          transfer.from_site_id,
          sourceLocationIds,
        );

        assertApprovalLines(updates, linesById);

        await updateTransferLines(
          tx,
          access.tenantId,
          id,
          updates.map((update) => {
            const line = linesById.get(update.id)!;
            return {
              lineId: update.id,
              guard: { approved_qty: line.approved_qty },
              data: {
                approved_qty: new Decimal(
                  update.approvedQty ?? line.requested_qty.toNumber(),
                ),
                ...(update.sourceLocationId && !line.source_location_id
                  ? { source_location_id: update.sourceLocationId }
                  : {}),
              },
            };
          }),
          (lineId) =>
            `Line ${lineId} changed during approval. Refresh and retry.`,
        );

        const guarded = await tx.stockTransfer.updateMany({
          where: {
            id,
            tenant_id: access.tenantId,
            status: StockTransferStatus.REQUESTED,
            version: dto.expectedVersion,
          },
          data: {
            status: StockTransferStatus.APPROVED,
            version: { increment: 1 },
            approved_by_user_id: access.userId,
          },
        });
        this.assertSingleUpdate(
          guarded,
          'Transfer changed during approval. Refresh and retry.',
        );

        return this.loadTransferForResponse(tx, access, id);
      },
      'APPROVED',
    );
  }

  async reject(
    id: string,
    dto: RejectStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    const access = await this.accessService.loadCallerAccess();
    // AUT-1683: the requesting site must see why; blank after trim counts as missing.
    const reason = dto.reason?.trim();

    return this.commitService.commitTransfer(
      access,
      'UPDATED',
      async (tx) => {
        const transfer = await this.loadTransfer(tx, access, id);
        this.accessService.assertTransferAccess(access, transfer, {
          requireFrom: true,
          requireAdmin: true,
        });
        if (transfer.status !== StockTransferStatus.REQUESTED) {
          throw new ConflictException(
            `Only REQUESTED transfers can be rejected (current: ${transfer.status}).`,
          );
        }

        if (!reason) {
          throw transferError(
            'STOCK_TRANSFER_REJECT_REASON_REQUIRED',
            'A reason is required to reject a transfer request.',
          );
        }

        const guarded = await tx.stockTransfer.updateMany({
          where: {
            id,
            tenant_id: access.tenantId,
            status: StockTransferStatus.REQUESTED,
            version: dto.expectedVersion,
          },
          data: {
            status: StockTransferStatus.REJECTED,
            version: { increment: 1 },
            reject_reason: reason,
          },
        });
        this.assertSingleUpdate(
          guarded,
          'Transfer changed during rejection. Refresh and retry.',
        );

        return this.loadTransferForResponse(tx, access, id);
      },
      'REJECTED',
    );
  }

  async cancel(
    id: string,
    dto: CancelStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    const access = await this.accessService.loadCallerAccess();

    return this.commitService.commitTransfer(access, 'UPDATED', async (tx) => {
      const transfer = await this.loadTransfer(tx, access, id);
      const { fromAccess } = this.accessService.assertTransferAccess(
        access,
        transfer,
        {},
      );
      if (
        transfer.requested_by_user_id !== access.userId &&
        !(fromAccess && access.isAdmin)
      ) {
        throw new ForbiddenException(
          'Only the requester or a from-site OWNER/ADMIN can cancel a transfer.',
        );
      }
      if (
        transfer.status !== StockTransferStatus.REQUESTED &&
        transfer.status !== StockTransferStatus.APPROVED
      ) {
        throw new ConflictException(
          `Only REQUESTED or APPROVED transfers can be cancelled (current: ${transfer.status}).`,
        );
      }

      const guarded = await tx.stockTransfer.updateMany({
        where: {
          id,
          tenant_id: access.tenantId,
          status: { in: ['REQUESTED', 'APPROVED'] },
          version: dto.expectedVersion,
        },
        data: {
          status: StockTransferStatus.CANCELLED,
          version: { increment: 1 },
          cancel_reason: dto.reason ?? null,
        },
      });
      this.assertSingleUpdate(
        guarded,
        'Transfer changed during cancellation. Refresh and retry.',
      );

      return this.loadTransferForResponse(tx, access, id);
    });
  }

  async ship(
    id: string,
    dto: ShipStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    const access = await this.accessService.loadCallerAccess();
    assertUniqueLineIds(dto.lines.map((line) => line.id));

    return this.commitService.commitTransfer(
      access,
      'UPDATED',
      async (tx) => {
        const transfer = await this.loadTransfer(tx, access, id);
        this.accessService.assertTransferAccess(access, transfer, {
          requireFrom: true,
        });
        if (transfer.status !== StockTransferStatus.APPROVED) {
          throw new ConflictException(
            `Only APPROVED transfers can be shipped (current: ${transfer.status}).`,
          );
        }
        this.assertExpectedVersion(transfer, dto.expectedVersion);
        await this.siteLockService.lockSitesForTransfer(
          tx,
          access.tenantId,
          transfer,
        );

        const linesById = new Map(
          transfer.lines.map((line) => [line.id, line]),
        );
        await assertRequestedBinsOnSite(
          tx,
          access.tenantId,
          transfer.from_site_id,
          dto.lines.flatMap((line) =>
            line.sourceLocationId ? [line.sourceLocationId] : [],
          ),
        );
        const frozenSourceByLine = resolveShipSources(
          transfer.lines,
          dto.lines,
        );
        const sourceLocationIds = [...frozenSourceByLine.values()];

        await assertSourceBinsValid(
          tx,
          access.tenantId,
          transfer.from_site_id,
          sourceLocationIds,
        );

        await assertShipAvailability(
          tx,
          access.tenantId,
          transfer.from_site_id,
          [...frozenSourceByLine.entries()].map(([lineId, locationId]) => {
            const line = linesById.get(lineId)!;
            return {
              lineId,
              sku: lineSku(line),
              itemId: line.catalog_item_id,
              locationId,
              quantity: line.approved_qty,
            };
          }),
        );

        const guarded = await tx.stockTransfer.updateMany({
          where: {
            id,
            tenant_id: access.tenantId,
            status: StockTransferStatus.APPROVED,
            version: dto.expectedVersion,
          },
          data: {
            status: StockTransferStatus.SHIPPED,
            version: { increment: 1 },
            shipped_by_user_id: access.userId,
          },
        });
        this.assertSingleUpdate(
          guarded,
          'Transfer changed during shipping. Refresh and retry.',
        );

        await updateTransferLines(
          tx,
          access.tenantId,
          id,
          transfer.lines.map((line) => ({
            lineId: line.id,
            guard: { shipped_qty: line.shipped_qty },
            data: {
              shipped_qty: line.approved_qty,
              source_location_id: frozenSourceByLine.get(line.id) ?? null,
            },
          })),
          (lineId) =>
            `Line ${lineId} changed during shipping. Refresh and retry.`,
        );

        await this.ledgerPostingService.writeShipLedgerPairs(
          tx,
          access.tenantId,
          {
            transfer,
            sourceByLine: [...frozenSourceByLine.entries()],
          },
        );

        return this.loadTransferForResponse(tx, access, id);
      },
      'SHIPPED',
    );
  }

  async receive(
    id: string,
    dto: ReceiveStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((l) => l.receiveQty));
    const access = await this.accessService.loadCallerAccess();
    assertUniqueLineIds(dto.lines.map((line) => line.id));

    const replayed = await this.commandService.findReplayableCommand(
      access.tenantId,
      id,
      StockTransferCommandAction.RECEIVE,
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
          const transfer = await this.loadTransfer(tx, access, id);
          this.accessService.assertTransferAccess(access, transfer, {
            requireTo: true,
          });
          if (transfer.status !== StockTransferStatus.SHIPPED) {
            throw new ConflictException(
              `Only SHIPPED transfers can receive stock (current: ${transfer.status}).`,
            );
          }
          this.assertExpectedVersion(transfer, dto.expectedVersion);
          await this.siteLockService.lockSitesForTransfer(
            tx,
            access.tenantId,
            transfer,
          );

          const linesById = new Map(
            transfer.lines.map((line) => [line.id, line]),
          );
          for (const update of dto.lines) {
            const line = linesById.get(update.id);
            if (!line) {
              throw transferError(
                'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
                `Line ${update.id} does not belong to this transfer.`,
                { lineId: update.id },
              );
            }
            assertLineQuantityWhole(line, update.receiveQty);
            if (line.shipped_qty.eq(0)) {
              throw transferError(
                'STOCK_TRANSFER_NOTHING_SHIPPED',
                `Line ${update.id} has nothing shipped to receive.`,
                { lineId: update.id, sku: lineSku(line) },
              );
            }
            const outstanding = line.shipped_qty
              .minus(line.received_qty)
              .minus(line.returned_qty)
              .minus(line.returning_qty);
            if (outstanding.lt(update.receiveQty)) {
              throw transferError(
                'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
                'Receive quantity exceeds the outstanding shipped quantity.',
                {
                  lineId: update.id,
                  sku: lineSku(line),
                  outstanding: outstanding.toString(),
                },
              );
            }
            if (
              line.dest_location_id &&
              line.dest_location_id !== update.destLocationId
            ) {
              const codes = await loadLocationCodes(
                tx,
                access.tenantId,
                transfer.to_site_id,
                [line.dest_location_id],
              );
              throw transferError(
                'STOCK_TRANSFER_DEST_BIN_FROZEN',
                'Destination bin of the line is frozen; received quantity must go to the frozen bin.',
                {
                  lineId: update.id,
                  sku: lineSku(line),
                  locationCode: codes.get(line.dest_location_id) ?? '',
                },
              );
            }
          }

          const destLocationIds = [
            ...new Set(dto.lines.map((update) => update.destLocationId)),
          ];
          await assertDestBinsValid(
            tx,
            access.tenantId,
            transfer.to_site_id,
            destLocationIds,
          );

          const guarded = await tx.stockTransfer.updateMany({
            where: {
              id,
              tenant_id: access.tenantId,
              status: StockTransferStatus.SHIPPED,
              version: dto.expectedVersion,
            },
            data: {
              version: { increment: 1 },
              received_by_user_id: access.userId,
            },
          });
          this.assertSingleUpdate(
            guarded,
            'Transfer changed during receiving. Refresh and retry.',
          );

          await updateTransferLines(
            tx,
            access.tenantId,
            id,
            dto.lines.map((update) => {
              const line = linesById.get(update.id)!;
              return {
                lineId: update.id,
                guard: {
                  received_qty: line.received_qty,
                  returned_qty: line.returned_qty,
                  returning_qty: line.returning_qty,
                },
                data: {
                  received_qty: { increment: update.receiveQty },
                  ...(line.dest_location_id
                    ? {}
                    : { dest_location_id: update.destLocationId }),
                },
              };
            }),
            (lineId) =>
              `Line ${lineId} changed during receiving. Refresh and retry.`,
          );

          await this.ledgerPostingService.writeSettlementLedgerPairs(
            tx,
            access.tenantId,
            {
              transfer,
              movements: dto.lines.map((update) => {
                const line = linesById.get(update.id)!;
                return {
                  line,
                  quantity: update.receiveQty,
                  inLocationId: update.destLocationId,
                };
              }),
            },
          );

          return await this.commandService.settleAndStoreCommand(
            tx,
            access.tenantId,
            id,
            [...access.accessBySite.keys()],
            StockTransferCommandAction.RECEIVE,
            dto.idempotencyKey,
            dto,
          );
        },
      );
    } catch (error) {
      return await this.commandService.replayOrRethrow(
        error,
        id,
        StockTransferCommandAction.RECEIVE,
        dto.idempotencyKey,
        dto,
        access,
      );
    }
  }

  async returnTransfer(
    id: string,
    dto: ReturnStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    assertStockTransferQtysWithinLimit(dto.lines.map((l) => l.returnQty));
    const access = await this.accessService.loadCallerAccess();
    assertUniqueLineIds(dto.lines.map((line) => line.id));

    const replayed = await this.commandService.findReplayableCommand(
      access.tenantId,
      id,
      StockTransferCommandAction.RETURN,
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
          const transfer = await this.loadTransfer(tx, access, id);
          this.accessService.assertTransferAccess(access, transfer, {
            requireTo: true,
            allowFromAdmin: true,
          });
          if (transfer.status !== StockTransferStatus.SHIPPED) {
            throw new ConflictException(
              `Only SHIPPED transfers can return stock (current: ${transfer.status}).`,
            );
          }
          this.assertExpectedVersion(transfer, dto.expectedVersion);
          if (transfer.return_reason && transfer.return_reason !== dto.reason) {
            throw new ConflictException(
              `This transfer was already returned with reason ${transfer.return_reason}; a further return must use the same reason.`,
            );
          }
          await this.siteLockService.lockSitesForTransfer(
            tx,
            access.tenantId,
            transfer,
          );

          const linesById = new Map(
            transfer.lines.map((line) => [line.id, line]),
          );
          for (const update of dto.lines) {
            const line = linesById.get(update.id);
            if (!line) {
              throw transferError(
                'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
                `Line ${update.id} does not belong to this transfer.`,
                { lineId: update.id },
              );
            }
            if (line.shipped_qty.eq(0) || !line.source_location_id) {
              throw transferError(
                'STOCK_TRANSFER_NOTHING_SHIPPED',
                `Line ${update.id} has no shipped stock to return.`,
                { lineId: update.id, sku: lineSku(line) },
              );
            }
            const unreceived = line.shipped_qty
              .minus(line.received_qty)
              .minus(line.returned_qty)
              .minus(line.returning_qty);
            if (unreceived.lt(update.returnQty)) {
              throw transferError(
                'STOCK_TRANSFER_RETURN_EXCEEDS_UNRECEIVED',
                'Return quantity exceeds the unreceived quantity.',
                {
                  lineId: update.id,
                  sku: lineSku(line),
                  outstanding: unreceived.toString(),
                },
              );
            }
          }

          const guarded = await tx.stockTransfer.updateMany({
            where: {
              id,
              tenant_id: access.tenantId,
              status: StockTransferStatus.SHIPPED,
              version: dto.expectedVersion,
            },
            data: { version: { increment: 1 }, return_reason: dto.reason },
          });
          this.assertSingleUpdate(
            guarded,
            'Transfer changed during return. Refresh and retry.',
          );

          await updateTransferLines(
            tx,
            access.tenantId,
            id,
            dto.lines.map((update) => {
              const line = linesById.get(update.id)!;
              return {
                lineId: update.id,
                guard: {
                  received_qty: line.received_qty,
                  returned_qty: line.returned_qty,
                  returning_qty: line.returning_qty,
                },
                data: {
                  returning_qty: { increment: update.returnQty },
                  ...wrongItemData(dto.reason, update.wrongItemNote),
                },
              };
            }),
            (lineId) =>
              `Line ${lineId} changed during return. Refresh and retry.`,
          );

          return await this.commandService.settleAndStoreCommand(
            tx,
            access.tenantId,
            id,
            [...access.accessBySite.keys()],
            StockTransferCommandAction.RETURN,
            dto.idempotencyKey,
            dto,
            {
              actorUserId: access.userId,
              lines: dto.lines.map((update) => {
                const { catalog_item: item } = linesById.get(update.id)!;
                return {
                  sku: item?.sku ?? null,
                  name: item?.name ?? null,
                  quantity: String(update.returnQty),
                };
              }),
            },
          );
        },
      );
    } catch (error) {
      return await this.commandService.replayOrRethrow(
        error,
        id,
        StockTransferCommandAction.RETURN,
        dto.idempotencyKey,
        dto,
        access,
      );
    }
  }

  private loadTransfer(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    id: string,
  ) {
    return this.queryService.loadTransfer(tx, access.tenantId, id, [
      ...access.accessBySite.keys(),
    ]);
  }

  /** The read whose result becomes the response; bin codes resolve here only. */
  private loadTransferForResponse(
    tx: Prisma.TransactionClient,
    access: CallerAccess,
    id: string,
  ) {
    return this.queryService.loadTransferWithLineBins(tx, access.tenantId, id, [
      ...access.accessBySite.keys(),
    ]);
  }

  private assertExpectedVersion(
    transfer: { version: number },
    expectedVersion: number,
  ): void {
    if (transfer.version !== expectedVersion) {
      throw new ConflictException(
        `Version conflict: expected ${expectedVersion}, current ${transfer.version}.`,
      );
    }
  }

  private assertSingleUpdate(
    result: { count: number },
    conflictMessage: string,
  ): void {
    if (result.count !== 1) {
      throw new ConflictException(conflictMessage);
    }
  }
}

type TransferLineChange = {
  lineId: string;
  guard: Prisma.StockTransferLineWhereInput;
  data: Prisma.StockTransferLineUncheckedUpdateManyInput;
};

/**
 * Applies guarded line updates with one updateMany per distinct guard and data, so lines with equal values share a
 * statement. A stale count names the first line of its group; the whole transaction rolls back either way.
 */
async function updateTransferLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  transferId: string,
  changes: TransferLineChange[],
  staleMessage: (lineId: string) => string,
): Promise<void> {
  const groups = new Map<string, TransferLineChange[]>();
  for (const change of changes) {
    const key = JSON.stringify([change.guard, change.data]);
    groups.set(key, [...(groups.get(key) ?? []), change]);
  }
  for (const group of groups.values()) {
    const result = await tx.stockTransferLine.updateMany({
      where: {
        tenant_id: tenantId,
        transfer_id: transferId,
        id: { in: group.map((change) => change.lineId) },
        ...group[0].guard,
      },
      data: group[0].data,
    });
    if (result.count !== group.length) {
      throw new ConflictException(staleMessage(group[0].lineId));
    }
  }
}

/** WRONG_DELIVERY keeps what was in the parcel instead; other reasons record nothing. */
function wrongItemData(reason: StockTransferReturnReason, note?: string) {
  const text = note?.trim();
  return reason === StockTransferReturnReason.WRONG_DELIVERY && text
    ? { wrong_item_note: text }
    : {};
}

function assertTransferLinesWhole(
  lines: ReadonlyArray<{ catalogItemId: string; requestedQty: number }>,
  items: ReadonlyArray<{ id: string; unit: string | null }>,
): void {
  const unitById = new Map(items.map((item) => [item.id, item.unit]));
  for (const line of lines) {
    assertStockQuantityValid({
      unit: unitById.get(line.catalogItemId),
      quantity: line.requestedQty,
    });
  }
}

function assertApprovalLines(
  updates: ApproveStockTransferLineDto[],
  linesById: ReadonlyMap<
    string,
    {
      id: string;
      requested_qty: Decimal;
      source_location_id: string | null;
      catalog_item?: { sku: string; unit?: string | null } | null;
    }
  >,
): void {
  for (const update of updates) {
    const line = linesById.get(update.id);
    if (!line) {
      throw transferError(
        'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
        `Line ${update.id} does not belong to this transfer.`,
        { lineId: update.id },
      );
    }
    const approvedQty = new Decimal(
      update.approvedQty ?? line.requested_qty.toNumber(),
    );
    assertLineQuantityWhole(line, approvedQty);
    if (approvedQty.lt(0) || approvedQty.gt(line.requested_qty)) {
      throw transferError(
        'STOCK_TRANSFER_APPROVED_QTY_INVALID',
        'approvedQty must be between 0 and requestedQty.',
        {
          lineId: line.id,
          sku: lineSku(line),
          requested: line.requested_qty.toString(),
        },
      );
    }
    if (
      update.sourceLocationId &&
      line.source_location_id &&
      line.source_location_id !== update.sourceLocationId
    ) {
      throw transferError(
        'STOCK_TRANSFER_SOURCE_BIN_FROZEN',
        'Source bin of the line is already set and cannot be changed.',
        { lineId: line.id, sku: lineSku(line) },
      );
    }
  }
}

/** Validates the ship request against the transfer lines and returns the frozen source bin per shipped line. */
function resolveShipSources(
  lines: ShipSourceLine[],
  shipLines: ReadonlyArray<{ id: string; sourceLocationId?: string }>,
): Map<string, string> {
  const bodyById = new Map(shipLines.map((line) => [line.id, line]));
  assertShipCoversApprovedLines(lines, bodyById);

  const linesById = new Map(lines.map((line) => [line.id, line]));
  const frozenSourceByLine = new Map<string, string>();
  for (const [lineId, update] of bodyById) {
    const line = linesById.get(lineId);
    if (!line) {
      throw transferError(
        'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
        `Line ${lineId} does not belong to this transfer.`,
        { lineId },
      );
    }
    const sourceLocationId = resolveShipSource(line, update.sourceLocationId);
    if (sourceLocationId) {
      frozenSourceByLine.set(lineId, sourceLocationId);
    }
  }
  return frozenSourceByLine;
}

type ShipSourceLine = {
  id: string;
  approved_qty: Decimal;
  source_location_id: string | null;
  catalog_item?: { sku: string } | null;
};

function assertShipCoversApprovedLines(
  lines: ShipSourceLine[],
  bodyById: ReadonlyMap<string, unknown>,
): void {
  const positiveLines = lines.filter((line) => line.approved_qty.gt(0));
  if (positiveLines.length === 0) {
    throw transferError(
      'STOCK_TRANSFER_SHIP_NO_APPROVED_LINES',
      'At least one line must have approved_qty > 0 to ship.',
    );
  }
  for (const line of positiveLines) {
    if (!bodyById.has(line.id)) {
      throw transferError(
        'STOCK_TRANSFER_SHIP_LINE_MISSING',
        'Line has approved qty and must be included in the ship request.',
        { lineId: line.id, sku: lineSku(line) },
      );
    }
  }
}

/** Returns the source bin a line ships from, or null for a line with no approved qty. */
function resolveShipSource(
  line: ShipSourceLine,
  requestedSourceLocationId: string | undefined,
): string | null {
  if (line.approved_qty.eq(0)) {
    if (requestedSourceLocationId) {
      throw transferError(
        'STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED',
        'Line has no approved qty; a source bin cannot be set.',
        { lineId: line.id, sku: lineSku(line) },
      );
    }
    return null;
  }
  const sourceLocationId = requestedSourceLocationId ?? line.source_location_id;
  if (!sourceLocationId) {
    throw transferError(
      'STOCK_TRANSFER_SHIP_SOURCE_REQUIRED',
      'Line requires sourceLocationId to ship.',
      { lineId: line.id, sku: lineSku(line) },
    );
  }
  if (
    line.source_location_id &&
    requestedSourceLocationId &&
    line.source_location_id !== requestedSourceLocationId
  ) {
    throw transferError(
      'STOCK_TRANSFER_SOURCE_BIN_FROZEN',
      'Source bin of the line is frozen and cannot be changed.',
      { lineId: line.id, sku: lineSku(line) },
    );
  }
  return sourceLocationId;
}
