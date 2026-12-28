import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  WorkshopEstimateStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { lockWorkshopOrderForUpdate } from './workshop-check-in-lock.helpers.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import {
  resolveEstimateScope,
  scopedVersionWhere,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import type {
  DiscardWorkshopEstimateDto,
  DiscardWorkshopEstimateResponseDto,
  WorkshopEstimateDiscardPreviewDto,
} from './dto/workshop-estimate-discard-copy.dto.js';

/** An order opened by "Neuer Kostenvoranschlag" gets its estimate in the same request. */
const CREATED_FOR_ESTIMATE_WINDOW_MS = 60_000;

const ORDER_USE_SELECT = {
  status: true,
  purpose: true,
  odometer: true,
  fuel_level: true,
  reported_issue: true,
  notes: true,
  workshop_note: true,
  priority: true,
  mechanic_id: true,
  bay_id: true,
  scheduled_start_at: true,
  scheduled_end_at: true,
  bring_at: true,
  pickup_promised_at: true,
  approval_limit_cents: true,
  payer_order_number: true,
  payer_approval_number: true,
  payer_approval_limit_cents: true,
  payer_approval_date: true,
  payer_approval_name: true,
  payer_approval_recorded_at: true,
  payer_approval_document_key: true,
  online_booking_request_id: true,
  createdAt: true,
  check_in: { select: { id: true } },
  _count: {
    select: {
      tasks: true,
      media: true,
      invoices: true,
      loaner_bookings: true,
      inspections: true,
      down_payments: true,
      tyre_measurements: true,
      tyre_set_events: true,
      tyre_set_preparations: true,
      tyre_set_outbound_assignments: true,
      warranty_claims: true,
      warranty_approval_requests: true,
      signatureRequests: true,
      safety_defects: true,
      arrival_checks: true,
      inspectionMeasurements: true,
      inspectionMeasurementImports: true,
      inspectionMeasurementIdentities: true,
      stock_transfers: true,
      visits: true,
      appliedRegistrationIntakes: true,
      notification_outbox: true,
      resolved_vehicle_notices: true,
      vehicle_ledger_entries: true,
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

type OrderUse = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_USE_SELECT;
}>;

/** True when nothing was captured on the order and it was opened together with the estimate. */
export function isEmptyEstimateOrder(
  order: OrderUse,
  estimateCreatedAt: Date,
): boolean {
  const { status, purpose, createdAt, _count, ...columns } = order;
  // Every other selected column is something a person captured on the order.
  const captured = Object.values(columns).some((value) => value !== null);
  const used = Object.values(_count).some((count) => count > 0);
  return (
    status === WorkshopOrderStatus.INTAKE &&
    purpose === WorkshopOrderPurpose.CUSTOMER_REPAIR &&
    !captured &&
    !used &&
    estimateCreatedAt.getTime() - createdAt.getTime() <=
      CREATED_FOR_ESTIMATE_WINDOW_MS
  );
}

function notDiscardable(): ConflictException {
  return new ConflictException({
    code: 'ESTIMATE_NOT_DISCARDABLE',
    message: 'Only a draft that was never sent can be discarded.',
  });
}

/**
 * AUT-3893: "Entwurf verwerfen". Only the newest version, only a never sent draft. The number counter is not
 * touched, so the KVA number is never given out again.
 */
@Injectable()
export class WorkshopEstimateDiscardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(WorkshopIntakeService)
    private readonly intake: WorkshopIntakeService,
  ) {}

  async preview(versionId: string): Promise<WorkshopEstimateDiscardPreviewDto> {
    const { order, orderNumber, versionCount, estimateCreatedAt } =
      await this.loadDraft(await this.resolveScope(), versionId);
    return {
      orderNumber,
      orderCancellable:
        versionCount === 1 && isEmptyEstimateOrder(order, estimateCreatedAt),
    };
  }

  async discard(
    versionId: string,
    dto: DiscardWorkshopEstimateDto = {},
  ): Promise<DiscardWorkshopEstimateResponseDto> {
    const scope = await this.resolveScope();
    const draft = await this.loadDraft(scope, versionId);
    const cancelOrder =
      dto.cancelEmptyOrder === true &&
      draft.versionCount === 1 &&
      isEmptyEstimateOrder(draft.order, draft.estimateCreatedAt);
    await this.prisma.$transaction((tx) =>
      this.deleteDraftInTx(tx, scope, versionId, draft),
    );
    if (cancelOrder) {
      await this.intake.cancelOrder(draft.orderId);
    }
    return { orderId: draft.orderId, orderCancelled: cancelOrder };
  }

  private async deleteDraftInTx(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
    draft: { orderId: string; estimateId: string },
  ): Promise<void> {
    await lockWorkshopOrderForUpdate(tx, scope.tenantId, draft.orderId);
    // Conditional on the draft state, so a send that committed first wins.
    const deleted = await tx.workshopEstimateVersion.deleteMany({
      where: {
        ...scopedVersionWhere(versionId, scope),
        status: WorkshopEstimateStatus.DRAFT,
        sent_at: null,
        is_latest: true,
      },
    });
    if (deleted.count === 0) throw notDiscardable();
    const previous = await tx.workshopEstimateVersion.findFirst({
      where: { tenant_id: scope.tenantId, estimate_id: draft.estimateId },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (previous) {
      await tx.workshopEstimateVersion.updateMany({
        where: { id: previous.id, tenant_id: scope.tenantId },
        data: { is_latest: true },
      });
      return;
    }
    await tx.workshopEstimate.deleteMany({
      where: { id: draft.estimateId, tenant_id: scope.tenantId },
    });
  }

  private async loadDraft(scope: EstimateScope, versionId: string) {
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: scopedVersionWhere(versionId, scope),
      select: {
        status: true,
        sent_at: true,
        is_latest: true,
        estimate: {
          select: {
            id: true,
            createdAt: true,
            workshop_order_id: true,
            _count: { select: { versions: true } },
            workshop_order: {
              select: { order_number: true, ...ORDER_USE_SELECT },
            },
          },
        },
      },
    });
    if (!version) {
      throw new NotFoundException('Workshop estimate version not found');
    }
    if (
      version.status !== WorkshopEstimateStatus.DRAFT ||
      version.sent_at !== null ||
      !version.is_latest
    ) {
      throw notDiscardable();
    }
    const { estimate } = version;
    const { order_number: orderNumber, ...order } = estimate.workshop_order;
    return {
      estimateId: estimate.id,
      estimateCreatedAt: estimate.createdAt,
      versionCount: estimate._count.versions,
      orderId: estimate.workshop_order_id,
      orderNumber,
      order,
    };
  }

  private resolveScope(): Promise<EstimateScope> {
    return resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
  }
}
