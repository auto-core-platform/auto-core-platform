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
import {
  differenceNotice,
  type StockTransferNotice,
} from './stock-transfer.notification.js';
import { StockTransferLedgerPostingService } from './stock-transfer-ledger-posting.service.js';
import {
  assertDestBinsValid,
  assertShipAvailability,
  assertRequestedBinsOnSite,
  assertSourceBinsValid,
  assertUniqueLineIds,
} from './stock-transfer-line-validation.helpers.js';
import {
  releaseReservations,
  reserveForTransfer,
} from './stock-transfer-reservation.js';
import {
  assertLineQuantityWhole,
  lineSku,
  loadLocationCodes,
  transferError,
} from './stock-transfer-errors.js';
import {
  resolveShipSources,
  shipSourceData,
} from './stock-transfer-source-bins.js';
import { StockTransferQueryService } from './stock-transfer-query.service.js';
import { StockTransferSiteLockService } from './stock-transfer-site-lock.service.js';
import { attachLineBins, attachWorkshopOrders } from './stock-transfer-bins.js';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import { SerializedStockTransfer } from './stock-transfer-serializer.js';
import { updateTransferLines } from './stock-transfer-line-updates.js';
import { unreceivedQty } from './stock-transfer-outstanding.js';
import {
  lockJobForReceive,
  reserveReceivedForJob,
} from './stock-transfer-job-reservation.js';
import type { AtpService } from '../inventory/atp.service.js';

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
    private readonly atpService: AtpService,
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
      () => ({ kind: 'REQUESTED' }),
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

        await reserveForTransfer(
          tx,
          this.atpService,
          {
            tenantId: access.tenantId,
            siteId: transfer.from_site_id,
            transferId: id,
          },
          updates.map((update) => {
            const line = linesById.get(update.id)!;
            return {
              catalogItemId: line.catalog_item_id,
              sku: lineSku(line),
              quantity: new Decimal(
                update.approvedQty ?? line.requested_qty.toNumber(),
              ),
              presetLocationId:
                line.source_location_id ?? update.sourceLocationId ?? null,
            };
          }),
        );

        return this.loadTransferForResponse(tx, access, id);
      },
      () => ({ kind: 'APPROVED' }),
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
      () => ({ kind: 'REJECTED' }),
    );
  }

  async cancel(
    id: string,
    dto: CancelStockTransferDto,
  ): Promise<SerializedStockTransfer> {
    const access = await this.accessService.loadCallerAccess();
    // AUT-3555: the source site may already be packing an approved request.
    let wasApproved = false;

    return this.commitService.commitTransfer(
      access,
      'UPDATED',
      async (tx) => {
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

        await releaseReservations(tx, this.atpService, {
          tenant_id: access.tenantId,
          transfer_id: id,
        });

        wasApproved = transfer.status === StockTransferStatus.APPROVED;
        return this.loadTransferForResponse(tx, access, id);
      },
      () => (wasApproved ? { kind: 'CANCELLED' } : undefined),
    );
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
          dto.lines.flatMap((line) => [
            ...(line.sourceLocationId ? [line.sourceLocationId] : []),
            ...(line.sources ?? []).map((source) => source.locationId),
          ]),
        );
        const allocationsByLine = resolveShipSources(transfer.lines, dto.lines);
        const movements = [...allocationsByLine].flatMap(
          ([lineId, allocations]) =>
            allocations.map((allocation) => ({ lineId, ...allocation })),
        );
        const sourceLocationIds = movements.map((entry) => entry.locationId);

        await assertSourceBinsValid(
          tx,
          access.tenantId,
          transfer.from_site_id,
          sourceLocationIds,
        );

        // Transfer row first: cancel locks transfer, reservations and stock in this order too, so
        // the two cannot deadlock. A failed check below rolls the status back.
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

        // The transfer ships its own reserved stock; a failed check rolls the release back.
        await releaseReservations(tx, this.atpService, {
          tenant_id: access.tenantId,
          transfer_id: id,
        });

        await assertShipAvailability(
          tx,
          access.tenantId,
          transfer.from_site_id,
          movements.map((movement) => {
            const line = linesById.get(movement.lineId)!;
            return {
              ...movement,
              sku: lineSku(line),
              itemId: line.catalog_item_id,
            };
          }),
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
              ...shipSourceData(
                line.source_location_id,
                allocationsByLine.get(line.id),
              ),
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
            movements,
          },
        );

        return this.loadTransferForResponse(tx, access, id);
      },
      () => ({ kind: 'SHIPPED' }),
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

    let forOrder = false;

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

          forOrder = Boolean(transfer.workshop_order_id);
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
            const outstanding = unreceivedQty(line);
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

          // Order and task locks come before any stock row is touched.
          const job = await lockJobForReceive(tx, access.tenantId, transfer);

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

          const jobReservation = await reserveReceivedForJob(
            tx,
            this.atpService,
            access.tenantId,
            job,
            dto.lines.map((update) => ({
              catalogItemId: linesById.get(update.id)!.catalog_item_id,
              quantity: update.receiveQty,
              locationId: update.destLocationId,
            })),
          );

          return await this.commandService.settleAndStoreCommand(
            tx,
            access.tenantId,
            id,
            [...access.accessBySite.keys()],
            StockTransferCommandAction.RECEIVE,
            dto.idempotencyKey,
            dto,
            undefined,
            jobReservation,
          );
        },
        () => (forOrder ? { kind: 'RECEIVED' } : undefined),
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

    let reported: StockTransferNotice | undefined;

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
            const unreceived = unreceivedQty(line);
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

          // AUT-3542: goods that never arrived are not on their way back. They stay in transit until the
          // source site marks them found or writes them off.
          const notArrived =
            dto.reason === StockTransferReturnReason.NOT_ARRIVED;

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
                data: notArrived
                  ? { missing_qty: { increment: update.returnQty } }
                  : {
                      returning_qty: { increment: update.returnQty },
                      ...wrongItemData(dto.reason, update.wrongItemNote),
                    },
              };
            }),
            (lineId) =>
              `Line ${lineId} changed during return. Refresh and retry.`,
          );

          reported = differenceNotice(transfer.lines, dto);

          return await this.commandService.settleAndStoreCommand(
            tx,
            access.tenantId,
            id,
            [...access.accessBySite.keys()],
            StockTransferCommandAction.RETURN,
            dto.idempotencyKey,
            dto,
            // "Not arrived" announces no return: nothing is on its way back.
            notArrived
              ? undefined
              : {
                  actorUserId: access.userId,
                  lines: dto.lines.map((update) => {
                    const { catalog_item: item } = linesById.get(update.id)!;
                    return {
                      binCode: null,
                      sku: item?.sku ?? null,
                      name: item?.name ?? null,
                      quantity: String(update.returnQty),
                    };
                  }),
                },
          );
        },
        () => reported,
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
