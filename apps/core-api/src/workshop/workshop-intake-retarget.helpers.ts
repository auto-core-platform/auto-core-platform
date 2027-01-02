import {
  dropPrintedRepairOrders,
  payerUpdateData,
} from './workshop-order-payer.helpers.js';
import {
  assertResolvedWindowPlausible,
  parseScheduleInstant,
} from './workshop-schedule-instant.js';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  WorkshopOrderStatus,
  type WorkshopOrderPurpose,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import { lockReservationsForRelease } from '../purchase/purchase-lock.helpers.js';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import {
  assertActiveTargetSiteMembership,
  lockSitesAndAssertActive,
} from '../site/document-retarget.helpers.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { appendWorkshopOrderRescheduledIfMoved } from './workshop-domain-event.helpers.js';
import { assertAssignableBoardResources } from './workshop-board-assign.helpers.js';
import { planBringTime, type BringExisting } from './workshop-bring-plan.js';
import { ORDER_WITH_INVOICE_RELATIONS } from './workshop-intake-query.helpers.js';
import { lockAllTasksOfOrder } from './workshop-order-tasks-lock.js';
import {
  findActiveSiteBin,
  resolveDefaultSiteBin,
  type DefaultLocationsLookup,
} from './workshop-parts-return-location.helpers.js';
import {
  assertOrderFieldsNotStale,
  expectedFieldsWhere,
} from './workshop-order-field-conflict.helpers.js';

export interface AssertOrderRetargetingPrerequisitesParams {
  prisma: PrismaService | Prisma.TransactionClient;
  tenantContext: TenantContextService;
  tenantId: string;
  existing: {
    status: WorkshopOrderStatus;
    scheduled_start_at?: Date | null;
    scheduled_end_at?: Date | null;
  };
  dto: UpdateWorkshopOrderDto;
}

export interface ExecuteUpdateOrderRetargetingParams {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  partsRequisitionService: Pick<PartsRequisitionService, 'releaseReservation'>;
  domainEventStore: DomainEventStoreService;
  defaultLocations?: DefaultLocationsLookup;
  tenantId: string;
  id: string;
  existing: {
    site_id: string | null;
    bay_id: string | null;
    status: WorkshopOrderStatus;
    staging_location_id: string | null;
    reported_issue: string | null;
    notes: string | null;
    mechanic_id: string | null;
    scheduled_start_at: Date | null;
    scheduled_end_at: Date | null;
    purpose: WorkshopOrderPurpose;
  } & Omit<BringExisting, 'scheduled_start_at'>;
  persistedSiteId: string;
  dto: UpdateWorkshopOrderDto;
}

export interface ReleaseActiveOrderReservationsParams {
  tx: Prisma.TransactionClient;
  tenantId: string;
  siteId?: string;
  orderId: string;
  returnLocationId: string | null;
  returnLocationsByReservationId?: ReadonlyMap<string, string>;
  defaultLocations?: DefaultLocationsLookup;
  partsRequisitionService: Pick<PartsRequisitionService, 'releaseReservation'>;
}

async function resolveSiteFallbackReturnBin(
  params: ReleaseActiveOrderReservationsParams,
  reservation: {
    location_id?: string | null;
    workshop_task_line_item?: { catalog_item_id: string | null } | null;
  },
): Promise<string | null> {
  const siteId = params.siteId;
  if (!siteId) {
    return null;
  }
  if (reservation.location_id) {
    const originBin = await findActiveSiteBin(
      params.tx,
      params.tenantId,
      siteId,
      reservation.location_id,
    );
    if (originBin) {
      return originBin.id;
    }
  }
  const defaultBin = await resolveDefaultSiteBin({
    db: params.tx,
    tenantId: params.tenantId,
    siteId,
    catalogItemId: reservation.workshop_task_line_item?.catalog_item_id ?? null,
    originLocationId: reservation.location_id ?? null,
    defaultLocations: params.defaultLocations,
  });
  return defaultBin?.id ?? null;
}

async function resolveReturnLocationForStagedReservation(
  params: ReleaseActiveOrderReservationsParams,
  reservation: {
    id: string;
    location_id?: string | null;
    workshop_task_line_item?: { catalog_item_id: string | null } | null;
  },
): Promise<string> {
  const explicitOverride =
    params.returnLocationsByReservationId?.get(reservation.id) ??
    params.returnLocationId;
  if (explicitOverride) {
    return explicitOverride;
  }
  const fallbackBinId = await resolveSiteFallbackReturnBin(params, reservation);
  if (fallbackBinId) {
    return fallbackBinId;
  }
  throw new UnprocessableEntityException({
    code: 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED',
    message:
      'No active return bin found for staged parts. Please select a storage bin.',
  });
}

function findActiveOrderReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
) {
  return tx.partsReservation.findMany({
    where: {
      tenant_id: tenantId,
      status: {
        in: [
          PartsReservationStatus.OPEN,
          PartsReservationStatus.ORDERED,
          PartsReservationStatus.STAGED,
        ],
      },
      workshop_task_line_item: {
        workshop_task: { workshop_order_id: orderId },
      },
    },
    select: {
      id: true,
      quantity_staged: true,
      location_id: true,
      workshop_task_line_item_id: true,
      workshop_task_line_item: {
        select: { catalog_item_id: true, workshop_task_id: true },
      },
    },
  });
}

/** Releases the OPEN, ORDERED and STAGED part reservations of an order (site retarget and cancel). */
export async function releaseActiveOrderReservations(
  params: ReleaseActiveOrderReservationsParams,
): Promise<void> {
  const { tx, tenantId, orderId, returnLocationId, partsRequisitionService } =
    params;
  await lockReservationsForRelease(
    tx,
    tenantId,
    await findActiveOrderReservations(tx, tenantId, orderId),
  );
  // Read after the locks: a purchase order change may have ended a reservation while this waited.
  const reservations = await findActiveOrderReservations(tx, tenantId, orderId);

  for (const reservation of reservations) {
    const staged = new Prisma.Decimal(reservation.quantity_staged ?? 0);
    if (staged.gt(0)) {
      const targetLocationId = await resolveReturnLocationForStagedReservation(
        params,
        reservation,
      );
      await partsRequisitionService.releaseReservation(
        reservation.id,
        { returnLocationId: targetLocationId },
        tx,
      );
    } else {
      await partsRequisitionService.releaseReservation(
        reservation.id,
        returnLocationId ? { returnLocationId } : {},
        tx,
      );
    }
  }
}

function resolveNullableDate(
  value: string | undefined,
  fallback: Date | null,
): Date | null {
  return value ? parseScheduleInstant(value) : fallback;
}

export function buildWorkshopOrderRetargetData(
  existing: {
    reported_issue: string | null;
    notes: string | null;
    mechanic_id: string | null;
    scheduled_start_at: Date | null;
    scheduled_end_at: Date | null;
  },
  dto: UpdateWorkshopOrderDto,
): Prisma.WorkshopOrderUncheckedUpdateManyInput {
  return {
    site_id: dto.siteId,
    bay_id: dto.bayId,
    staging_location_id: null,
    reported_issue:
      dto.reportedIssue !== undefined
        ? dto.reportedIssue
        : existing.reported_issue,
    notes: dto.notes !== undefined ? dto.notes : existing.notes,
    workshop_note: dto.workshopNote,
    service_advisor_id: dto.serviceAdvisorId,
    ...payerUpdateData(dto),
    mechanic_id:
      dto.mechanicId !== undefined ? dto.mechanicId : existing.mechanic_id,
    scheduled_start_at: resolveNullableDate(
      dto.scheduledStartAt,
      existing.scheduled_start_at,
    ),
    scheduled_end_at: resolveNullableDate(
      dto.scheduledEndAt,
      existing.scheduled_end_at,
    ),
  };
}

export async function assertOrderRetargetingPrerequisites(
  params: AssertOrderRetargetingPrerequisitesParams,
): Promise<void> {
  const { prisma, tenantContext, tenantId, existing, dto } = params;
  if (existing.status !== WorkshopOrderStatus.SCHEDULED) {
    throw new UnprocessableEntityException(
      'Workshop order site can only be changed while SCHEDULED',
    );
  }

  if (dto.scheduledStartAt || dto.scheduledEndAt) {
    assertResolvedWindowPlausible(
      resolveNullableDate(
        dto.scheduledStartAt,
        existing.scheduled_start_at ?? null,
      ),
      resolveNullableDate(
        dto.scheduledEndAt,
        existing.scheduled_end_at ?? null,
      ),
    );
  }

  await assertActiveTargetSiteMembership(
    prisma,
    tenantContext,
    tenantId,
    dto.siteId!,
  );

  if (!dto.bayId) {
    throw new UnprocessableEntityException(
      'A bay on the target site is required when retargeting workshop order',
    );
  }

  const targetBay = await prisma.bay.findFirst({
    where: { id: dto.bayId, tenant_id: tenantId, site_id: dto.siteId! },
    select: { id: true },
  });
  if (!targetBay) {
    throw new UnprocessableEntityException(
      'A bay on the target site is required when retargeting workshop order',
    );
  }
}

export async function executeUpdateOrderRetargeting(
  params: ExecuteUpdateOrderRetargetingParams,
) {
  const {
    prisma,
    tenantContext,
    partsRequisitionService,
    domainEventStore,
    defaultLocations,
    tenantId,
    id,
    existing,
    persistedSiteId,
    dto,
  } = params;

  await assertOrderRetargetingPrerequisites({
    prisma,
    tenantContext,
    tenantId,
    existing,
    dto,
  });

  return prisma.$transaction(async (tx) => {
    // Tasks before the sites, as a goods receipt for the order: releasing its reservations below locks them.
    await lockAllTasksOfOrder(tx, { tenantId, orderId: id });
    await lockSitesAndAssertActive(tx, tenantId, [
      persistedSiteId,
      dto.siteId!,
    ]);
    // A new mechanic must work at the target site; one the order already has may stay (AUT-4924).
    if (dto.mechanicId !== existing.mechanic_id) {
      await assertAssignableBoardResources({
        tx,
        tenantId,
        siteId: dto.siteId!,
        mechanicId: dto.mechanicId,
      });
    }

    await releaseActiveOrderReservations({
      tx,
      tenantId,
      siteId: persistedSiteId,
      orderId: id,
      returnLocationId: null,
      defaultLocations,
      partsRequisitionService,
    });

    const start = resolveNullableDate(
      dto.scheduledStartAt,
      existing.scheduled_start_at,
    );
    const data = {
      ...buildWorkshopOrderRetargetData(existing, dto),
      // AUT-4622: a moved start takes the target site's rule and limit.
      ...(start
        ? await planBringTime({
            tx,
            tenantId,
            siteId: dto.siteId!,
            orderId: id,
            purpose: existing.purpose,
            start,
            existing,
            request: dto,
          })
        : {}),
    };

    const updateResult = await tx.workshopOrder.updateMany({
      where: {
        id,
        tenant_id: tenantId,
        site_id: persistedSiteId,
        status: WorkshopOrderStatus.SCHEDULED,
        ...(dto.expectedSiteId ? { site_id: dto.expectedSiteId } : {}),
        ...expectedFieldsWhere(dto),
      },
      data,
    });

    if (updateResult.count === 0) {
      await assertOrderFieldsNotStale(
        tx,
        { id, tenantId, siteId: persistedSiteId },
        dto,
      );
      throw new ConflictException(
        'Workshop order state or site changed concurrently. Please refresh.',
      );
    }
    if (dto.billToCustomerId !== undefined) {
      await dropPrintedRepairOrders(tx, tenantId, id);
    }

    await appendWorkshopOrderRescheduledIfMoved(tx, domainEventStore, {
      tenantId,
      siteId: dto.siteId!,
      orderId: id,
      previous: {
        bayId: existing.bay_id,
        startAt: existing.scheduled_start_at,
        endAt: existing.scheduled_end_at,
      },
      current: {
        bayId: dto.bayId !== undefined ? dto.bayId : existing.bay_id,
        startAt: resolveNullableDate(
          dto.scheduledStartAt,
          existing.scheduled_start_at,
        ),
        endAt: resolveNullableDate(
          dto.scheduledEndAt,
          existing.scheduled_end_at,
        ),
      },
    });

    return tx.workshopOrder.findFirstOrThrow({
      where: { id, tenant_id: tenantId, site_id: dto.siteId },
      include: ORDER_WITH_INVOICE_RELATIONS,
    });
  });
}
