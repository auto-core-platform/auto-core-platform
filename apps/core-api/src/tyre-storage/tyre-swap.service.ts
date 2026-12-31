import { BadRequestException, Injectable } from '@nestjs/common';
import type { TyreSetEventType } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { TyreSetSwapDto } from './dto/tyre-set-swap.dto.js';
import {
  hashTyreSetCreateRequest,
  normalizeIdempotencyKey,
  tyreSetIdempotencyConflict,
  type TyreSetCreateIdempotency,
} from './tyre-set-idempotency.js';
import { assertTyreStorageWrite } from './tyre-storage-access.js';
import { lockStorageFeeTasks } from './tyre-storage-fee.helpers.js';
import { TyreStorageService } from './tyre-storage.service.js';

type SwapScope = { tenantId: string; siteId: string; userId: string | null };

/** Books the check-out and the storage of the removed set in one transaction: both or nothing. */
@Injectable()
export class TyreSwapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly tyreStorage: TyreStorageService,
  ) {}

  async swap(dto: TyreSetSwapDto, rawIdempotencyKey?: string) {
    assertTyreStorageWrite(this.tenantContext);
    assertOneIncoming(dto);
    const scope: SwapScope = {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
      userId: this.tenantContext.getAuthenticatedUser()?.userId ?? null,
    };
    const idempotency = swapIdempotency(dto, scope, rawIdempotencyKey);
    const booked = await this.findBooked(dto, scope, idempotency);
    if (booked) return this.tyreStorage.findOne(booked);

    try {
      return await this.tyreStorage.findOne(
        await this.book(dto, scope, idempotency),
      );
    } catch (error) {
      // A repeat that raced the first request: that one booked both steps.
      const raced = await this.findBooked(dto, scope, idempotency);
      if (raced) return this.tyreStorage.findOne(raced);
      throw error;
    }
  }

  /** All checks run before the transaction; the two writes run inside it. */
  private async book(
    dto: TyreSetSwapDto,
    scope: SwapScope,
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<string> {
    const { workshopOrderId, odometer, locationId, binLabel, rimType } = dto;
    const { note, wheels, weightClass, billStorageFee } = dto;
    const { confirmOccupiedBin } = dto;
    const { confirmSeasonMismatch } = dto;
    const checkOut = await this.tyreStorage.planLocationEvent(
      dto.outgoingId,
      'CHECK_OUT',
      {
        workshopOrderId,
        odometer,
        note,
        confirmOtherSet: dto.confirmOtherSet,
        confirmOtherOwner: dto.confirmOtherOwner,
      },
    );
    const storeRemoved = await this.planRemovedSet(
      dto,
      {
        workshopOrderId,
        odometer,
        locationId,
        binLabel,
        rimType,
        wheels,
        weightClass,
        billStorageFee,
        confirmOccupiedBin,
        confirmSeasonMismatch,
      },
      scope,
      idempotency,
    );
    return this.prisma.$transaction(async (tx) => {
      // The check-out already takes a lock on the order row, the fee follows with the second step.
      await lockStorageFeeTasks(
        tx,
        scope.tenantId,
        billStorageFee ? { orderId: workshopOrderId } : undefined,
      );
      await checkOut(tx);
      return storeRemoved(tx);
    });
  }

  private async planRemovedSet(
    dto: TyreSetSwapDto,
    placement: Pick<
      TyreSetSwapDto,
      | 'workshopOrderId'
      | 'odometer'
      | 'locationId'
      | 'binLabel'
      | 'rimType'
      | 'wheels'
      | 'weightClass'
      | 'billStorageFee'
      | 'confirmOccupiedBin'
      | 'confirmSeasonMismatch'
    >,
    scope: SwapScope,
    idempotency: TyreSetCreateIdempotency | null,
  ) {
    const { incomingId, newSet } = dto;
    if (newSet) {
      const create = await this.tyreStorage.planSetCreate(
        { ...newSet, ...placement },
        scope,
        idempotency,
      );
      return async (tx: Parameters<typeof create>[0]) => (await create(tx)).id;
    }
    const checkIn = await this.tyreStorage.planLocationEvent(
      incomingId!,
      'CHECK_IN',
      placement,
    );
    return async (tx: Parameters<typeof checkIn>[0]) => {
      await checkIn(tx);
      return incomingId!;
    };
  }

  /**
   * Id of the removed set when this exact swap is already booked (the answer
   * got lost), else null. A new set is found by its key, a known one by the
   * two ledger entries the swap writes.
   */
  private async findBooked(
    dto: TyreSetSwapDto,
    scope: SwapScope,
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<string | null> {
    if (dto.newSet) return this.findCreated(scope, idempotency);
    const incomingId = dto.incomingId!;
    const handedOut = await this.latestEventMatches(
      scope,
      dto.outgoingId,
      'CHECK_OUT',
      dto,
    );
    if (!handedOut) return null;
    const stored = await this.latestEventMatches(
      scope,
      incomingId,
      'CHECK_IN',
      dto,
    );
    return stored ? incomingId : null;
  }

  private async findCreated(
    { tenantId, siteId, userId }: SwapScope,
    idempotency: TyreSetCreateIdempotency | null,
  ): Promise<string | null> {
    if (!idempotency) return null;
    const existing = await this.prisma.tyreSet.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        created_by_user_id: userId,
        idempotency_key: idempotency.key,
      },
      select: { id: true, request_hash: true },
    });
    if (!existing) return null;
    if (existing.request_hash !== idempotency.hash) {
      throw tyreSetIdempotencyConflict();
    }
    return existing.id;
  }

  private async latestEventMatches(
    { tenantId, siteId }: SwapScope,
    tyreSetId: string,
    eventType: TyreSetEventType,
    dto: TyreSetSwapDto,
  ): Promise<boolean> {
    const event = await this.prisma.tyreSetEvent.findFirst({
      where: {
        tenant_id: tenantId,
        tyre_set_id: tyreSetId,
        tyre_set: { site_id: siteId },
      },
      orderBy: { occurred_at: 'desc' },
      include: { tyre_set: { select: { rim_type: true } } },
    });
    if (
      event?.event_type !== eventType ||
      event.workshop_order_id !== dto.workshopOrderId ||
      event.odometer !== (dto.odometer ?? null)
    ) {
      return false;
    }
    return (
      eventType === 'CHECK_OUT' ||
      (storedAt(event, dto) && hasRimType(event.tyre_set, dto))
    );
  }
}

function storedAt(
  event: { to_location_id: string | null; bin_label: string | null },
  dto: TyreSetSwapDto,
): boolean {
  const bin = dto.binLabel?.trim().toUpperCase();
  return (
    event.to_location_id === dto.locationId && (!bin || event.bin_label === bin)
  );
}

/** A repeat with another rim pick is not the booked swap. */
function hasRimType(
  set: { rim_type: TyreSetSwapDto['rimType'] | null },
  dto: TyreSetSwapDto,
): boolean {
  return !dto.rimType || set.rim_type === dto.rimType;
}

function assertOneIncoming(dto: TyreSetSwapDto): void {
  if (
    Boolean(dto.incomingId) === Boolean(dto.newSet) ||
    dto.incomingId === dto.outgoingId
  ) {
    throw new BadRequestException(
      'A swap needs exactly one removed set: incomingId (not outgoingId) or newSet.',
    );
  }
}

function swapIdempotency(
  dto: TyreSetSwapDto,
  { userId, siteId }: SwapScope,
  rawKey: string | undefined,
): TyreSetCreateIdempotency | null {
  const key = normalizeIdempotencyKey(rawKey);
  // The confirmations are no part of what is booked: a repeat of a confirmed swap starts without it.
  const request = {
    ...dto,
    confirmOtherSet: undefined,
    confirmOtherOwner: undefined,
    confirmOccupiedBin: undefined,
    confirmSeasonMismatch: undefined,
  };
  return key && userId
    ? { key, hash: hashTyreSetCreateRequest(request, userId, siteId) }
    : null;
}
