import { Inject, Injectable } from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import type {
  CreateWorkshopEstimateQuoteDto,
  WorkshopEstimateQuoteResponseDto,
} from './dto/create-workshop-estimate-quote.dto.js';
import { vehicleHasActiveOrderConflict } from './workshop-intake-scheduled.helpers.js';
import { LIVE_ORDER_STATUSES } from './workshop-intake-query.helpers.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopEstimateService } from './workshop-estimate.service.js';
import { resolveEstimateScope } from './workshop-estimate-scope.js';

const REUSABLE_STATUSES: ReadonlySet<WorkshopOrderStatus> = new Set([
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
]);

/** AUT-2658: id and number of the newest version; follow-up endpoints take the version id, not the estimate id. */
function newestVersion(
  versions: ReadonlyArray<{ id: string; version: number }>,
): {
  versionId: string;
  version: number;
} {
  const [first, ...rest] = versions;
  if (!first) {
    throw new Error('Workshop estimate has no version');
  }
  const newest = rest.reduce((a, b) => (b.version > a.version ? b : a), first);
  return { versionId: newest.id, version: newest.version };
}

/**
 * AUT-1918: "Neuer Kostenvoranschlag" in one call. Reuses the open order of the vehicle, otherwise opens an INTAKE
 * order without intake values, and makes sure the order has an estimate. Rights, tenant and site are checked by
 * the estimate scope; the order and estimate writes run through the existing commands.
 */
@Injectable()
export class WorkshopEstimateQuoteService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(WorkshopIntakeService)
    private readonly intake: WorkshopIntakeService,
    @Inject(WorkshopEstimateService)
    private readonly estimates: WorkshopEstimateService,
  ) {}

  async create(
    dto: CreateWorkshopEstimateQuoteDto,
  ): Promise<WorkshopEstimateQuoteResponseDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const live = await this.prisma.workshopOrder.findFirst({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        vehicle_id: dto.vehicleId,
        status: { in: LIVE_ORDER_STATUSES },
      },
      select: { id: true, order_number: true },
    });
    if (live) {
      return this.reuseOpenOrder(live, scope.tenantId, dto);
    }
    const order = await this.intake.createForEstimate({
      customerId: dto.customerId,
      vehicleId: dto.vehicleId,
      overrideCustomerBlock: dto.overrideCustomerBlock,
      blockOverrideReason: dto.blockOverrideReason,
    });
    const estimate = await this.estimates.createForOrder(
      order.id,
      dto,
      dto.requested_by_customer,
    );
    return {
      orderId: order.id,
      orderNumber: order.order_number,
      estimateId: estimate.id,
      estimateNumber: estimate.estimate_number,
      ...newestVersion(estimate.versions),
      reused: false,
      warnings: await this.holderWarnings(scope.tenantId, dto),
    };
  }

  /** AUT-2531: a customer other than the holder is allowed; the answer only says so (holder must be set). */
  private async holderWarnings(
    tenantId: string,
    dto: CreateWorkshopEstimateQuoteDto,
  ): Promise<WorkshopEstimateQuoteResponseDto['warnings']> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: dto.vehicleId, tenant_id: tenantId },
      select: { customer_id: true },
    });
    return vehicle?.customer_id && vehicle.customer_id !== dto.customerId
      ? ['CUSTOMER_NOT_VEHICLE_HOLDER']
      : [];
  }

  private async reuseOpenOrder(
    live: { id: string; order_number: string },
    tenantId: string,
    dto: CreateWorkshopEstimateQuoteDto,
  ): Promise<WorkshopEstimateQuoteResponseDto> {
    const order = await this.prisma.workshopOrder.findFirstOrThrow({
      where: { id: live.id, tenant_id: tenantId },
      select: {
        status: true,
        customer_id: true,
        estimates: {
          select: {
            id: true,
            estimate_number: true,
            versions: {
              select: { id: true, version: true },
              orderBy: { version: 'desc' },
              take: 1,
            },
          },
          take: 1,
        },
      },
    });
    if (
      !REUSABLE_STATUSES.has(order.status) ||
      order.customer_id !== dto.customerId
    ) {
      throw vehicleHasActiveOrderConflict(live);
    }
    const existing = order.estimates[0];
    const created = existing
      ? undefined
      : await this.estimates.createForOrder(
          live.id,
          dto,
          dto.requested_by_customer,
        );
    return {
      orderId: live.id,
      orderNumber: live.order_number,
      estimateId: existing?.id ?? created!.id,
      estimateNumber: existing?.estimate_number ?? created!.estimate_number,
      ...newestVersion(existing?.versions ?? created!.versions),
      reused: true,
      warnings: await this.holderWarnings(tenantId, dto),
    };
  }
}
