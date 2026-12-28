import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  EstimateCustomerReaction,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import type {
  ResolveWorkshopExtraWorkDto,
  WorkshopExtraWorkIssuedDto,
  WorkshopExtraWorkResolutionDto,
} from './dto/resolve-workshop-extra-work.dto.js';
import {
  EXTRA_WORK_AUDIT_SOURCE,
  extraWorkConflict,
  loadExtraWorkState,
  type ExtraWorkState,
} from './workshop-estimate-extra-work.js';
import {
  assertWithinApproved,
  limitOrderToApproved,
} from './workshop-extra-work-limit.js';
import {
  assertGoodwillPayer,
  findIssuedBlockers,
  hasGoodwillPayer,
  moveIssuedExtraLines,
} from './workshop-extra-work-issued.js';
import { assertSplitInvoicingAllowedFor } from './workshop-cost-bearer.helpers.js';
import { isSplitInvoicingEnabled } from '../invoices/invoice-split-creation.helpers.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import {
  resolveActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';

/** Small tolerance for the clock of the advisor's device. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** The answer as field changes, so "Änderungsverlauf" shows the proof of consent without the raw data. */
function changeOf(
  dto: ResolveWorkshopExtraWorkDto,
  before: ExtraWorkState,
  after: ExtraWorkState,
  removed: string[],
  moved: string[],
) {
  const set = (value: string | undefined) => ({
    before: null,
    after: value ?? null,
  });
  return {
    extra_work_answer: set(dto.mode),
    total_gross: { before: before.currentGross, after: after.currentGross },
    ...(dto.mode === 'CUSTOMER_AGREED'
      ? {
          agreed_by_name: set(dto.agreed_by_name),
          agreed_at: set(dto.agreed_at),
          channel: set(dto.channel),
          amount_gross: set(dto.amount_gross),
        }
      : { removed_lines: { before: removed, after: [] } }),
    ...(moved.length > 0
      ? {
          moved_lines: { before: null, after: moved },
          moved_to_cost_bearer: set(dto.issued_lines_bearer),
          move_reason: set(dto.reason),
        }
      : {}),
  };
}

/**
 * AUT-3871: records the way the advisor chose for declined or unconfirmed extra work, in the audit trail of the order.
 * Completing and invoicing then pass while the lines stay as they are.
 */
@Injectable()
export class WorkshopExtraWorkResolutionService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(PartsRequisitionService)
    private readonly partsReservations: PartsRequisitionService,
    @Inject(AtpService) private readonly atp: AtpService,
  ) {}

  /** AUT-4400: what the dialog must ask about before the order can be limited. */
  async findIssued(orderId: string): Promise<WorkshopExtraWorkIssuedDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    return this.prisma.$transaction(async (tx) => {
      const lineScope = {
        tx,
        tenantId: scope.tenantId,
        siteId: scope.siteId,
      };
      const state = await this.loadOpenState(tx, scope, orderId);
      return {
        split_invoicing_enabled: await isSplitInvoicingEnabled(
          tx,
          scope.tenantId,
        ),
        goodwill_payer_configured: await hasGoodwillPayer(lineScope, orderId),
        issued_lines: await findIssuedBlockers(lineScope, state),
      };
    });
  }

  async resolve(
    orderId: string,
    dto: ResolveWorkshopExtraWorkDto,
  ): Promise<WorkshopExtraWorkResolutionDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actor = {
      userId: await resolveActorUserId({
        prisma: this.prisma,
        tenantContext: this.tenantContext,
        tenantId: scope.tenantId,
      }),
      role: this.tenantContext.getAuthenticatedUser()?.role ?? null,
    };
    const total = await this.prisma.$transaction((tx) =>
      this.resolveInTx(tx, scope, orderId, dto, actor),
    );
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      scope.tenantId,
      orderId,
    );
    return { mode: dto.mode, total_gross: total };
  }

  private async resolveInTx(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
    dto: ResolveWorkshopExtraWorkDto,
    actor: { userId: string; role: string | null },
  ): Promise<string> {
    const before = await this.loadOpenState(tx, scope, orderId);
    let after = before;
    let removed: string[] = [];
    let moved: string[] = [];
    if (dto.mode === 'LIMIT_TO_APPROVED') {
      let toLimit = before;
      if (dto.issued_lines_bearer) {
        await assertSplitInvoicingAllowedFor(tx, scope.tenantId, [
          dto.issued_lines_bearer,
        ]);
        const lineScope = {
          tx,
          tenantId: scope.tenantId,
          siteId: scope.siteId,
        };
        if (dto.issued_lines_bearer === 'GOODWILL') {
          await assertGoodwillPayer(lineScope, orderId);
        }
        moved = await moveIssuedExtraLines(
          lineScope,
          before,
          dto.issued_lines_bearer,
        );
        toLimit = await this.loadOpenState(tx, scope, orderId);
      }
      removed = await limitOrderToApproved(
        {
          tx,
          tenantId: scope.tenantId,
          siteId: scope.siteId,
          atp: this.atp,
          releaseReservation: (reservationId, options, client) =>
            this.partsReservations.releaseReservation(
              reservationId,
              options,
              client,
            ),
        },
        toLimit,
      );
      after = await this.loadOpenState(tx, scope, orderId);
      assertWithinApproved(after);
    } else {
      await this.recordConsent(tx, scope.tenantId, before, dto, actor.userId);
    }
    const diff = changeOf(dto, before, after, removed, moved);
    await tx.auditLog.create({
      data: {
        tenant_id: scope.tenantId,
        entity_type: 'WorkshopOrder',
        entity_id: orderId,
        action: AuditLogAction.UPDATE,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        actor_type: AuditActorType.USER,
        source: EXTRA_WORK_AUDIT_SOURCE,
        diff,
        changed_fields: Object.keys(diff),
        after: {
          mode: dto.mode,
          estimate_number: before.estimateNumber,
          approved_total_gross: before.approvedGross,
          total_gross_before: before.currentGross,
          total_gross: after.currentGross,
          declined_version: after.declined?.version ?? null,
          line_fingerprint: after.lineFingerprint,
          removed_lines: removed,
          ...(moved.length > 0
            ? {
                moved_lines: moved,
                moved_to_cost_bearer: dto.issued_lines_bearer,
                move_reason: dto.reason,
              }
            : {}),
          ...(dto.mode === 'CUSTOMER_AGREED'
            ? {
                agreed_by_name: dto.agreed_by_name,
                agreed_at: dto.agreed_at,
                channel: dto.channel,
                amount_gross: dto.amount_gross,
              }
            : {}),
        },
      },
    });
    return after.currentGross;
  }

  private async loadOpenState(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    orderId: string,
  ): Promise<ExtraWorkState> {
    const order = await tx.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: scope.tenantId, site_id: scope.siteId },
      select: { status: true, tasks: { select: { id: true } } },
    });
    if (!order) {
      throw new NotFoundException('Workshop order not found');
    }
    if (
      order.status === WorkshopOrderStatus.INVOICED ||
      order.status === WorkshopOrderStatus.CANCELLED
    ) {
      throw new ConflictException({
        code: 'WORKSHOP_ORDER_CLOSED',
        message: 'An invoiced or cancelled order takes no change.',
      });
    }
    // Task rows first, the lock order of line edits and completion.
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_tasks',
      tenantId: scope.tenantId,
      ids: order.tasks.map((task) => task.id),
      siteId: scope.siteId,
    });
    const estimate = await tx.workshopEstimate.findFirst({
      where: { tenant_id: scope.tenantId, workshop_order_id: orderId },
      select: {
        estimate_number: true,
        versions: {
          orderBy: { version: 'desc' },
          select: {
            id: true,
            version: true,
            status: true,
            updatedAt: true,
            approvals: {
              where: { revoked_at: null },
              orderBy: { decided_at: 'desc' },
              take: 1,
              select: { decided_at: true },
            },
          },
        },
      },
    });
    const state = estimate
      ? await loadExtraWorkState(tx, {
          tenantId: scope.tenantId,
          siteId: scope.siteId,
          orderId,
          estimateNumber: estimate.estimate_number,
          versions: estimate.versions,
        })
      : null;
    if (!state) {
      throw new ConflictException({
        code: 'OVERRUN_NOT_DETECTED',
        message: 'The order has no approved estimate to compare with.',
      });
    }
    return state;
  }

  /** The consent counts only for the total of now and when it was given after a decline and not in the future. */
  private async recordConsent(
    tx: Prisma.TransactionClient,
    tenantId: string,
    state: ExtraWorkState,
    dto: ResolveWorkshopExtraWorkDto,
    actorUserId: string,
  ): Promise<void> {
    const amount = new Prisma.Decimal(dto.amount_gross as string);
    const agreedAt = new Date(dto.agreed_at as string);
    if (!amount.equals(state.currentGross)) {
      throw extraWorkConflict(state);
    }
    if (
      agreedAt.getTime() > Date.now() + FUTURE_TOLERANCE_MS ||
      // The time field has minutes only, so the minute of the decline still counts.
      (state.declined &&
        agreedAt.getTime() < state.declined.decidedAt.getTime() - 60_000)
    ) {
      throw new ConflictException({
        code: 'WORKSHOP_ESTIMATE_CONSENT_TIME',
        message:
          'The consent must be dated after the decline and not in the future.',
      });
    }
    // Closes the open overrun of the baseline, so the order no longer asks for a customer notice.
    await tx.workshopEstimateOverrun.updateMany({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: state.baselineVersionId,
      },
      data: {
        notified_at: agreedAt,
        notified_channel: dto.channel,
        notified_by_user_id: actorUserId,
        notified_amount_gross: amount,
        customer_reaction: EstimateCustomerReaction.AGREED,
        note: dto.agreed_by_name,
        is_open: false,
      },
    });
  }
}
