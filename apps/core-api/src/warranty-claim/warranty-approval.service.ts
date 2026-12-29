import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CostBearer,
  Prisma,
  WarrantyApprovalStatus,
  WarrantyClaimStatus,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { discountedLineNet } from '../invoices/line-net.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { toViennaDayString } from '../vehicle/pickerl/pickerl-date.util.js';
import {
  pricingBearers,
  repriceApprovedLines,
  syncPayerLaborRates,
} from '../workshop/workshop-payer-prices.js';
import { guardBilledLines } from '../workshop/workshop-billed-lines.js';
import { assertSplitInvoicingAllowedFor } from '../workshop/workshop-cost-bearer.helpers.js';
import { incrementTaskLineItemsVersion } from '../workshop/workshop-task-line-items.helpers.js';
import type {
  AnswerWarrantyApprovalDto,
  ApplyWarrantyApprovalDto,
  CreateWarrantyApprovalDto,
  WarrantyApprovalResponseDto,
} from './dto/warranty-approval.dto.js';
import {
  plannedLinesOf,
  proposalOf,
  repairLinesOf,
  toWarrantyApprovalResponse,
  type OrderRepairLine,
  type WarrantyApprovalRow,
} from './warranty-approval.mapper.js';
import {
  WARRANTY_APPROVAL_ERROR_CODES,
  bearerForCustomerShare,
  changedShares,
  keptAtShopPrice,
  isApprovedStatus,
  isOrderSettled,
  supersededIds,
} from './warranty-approval.rules.js';
import {
  assertWarrantyClaimAccess,
  parseWarrantyClaimDay,
} from './warranty-claim.rules.js';
import type { WarrantyClaimResponse } from './warranty-claim.mapper.js';
import { WarrantyClaimService } from './warranty-claim.service.js';

const ENTITY_TYPE = 'WarrantyApprovalRequest';

type Scope = { tenantId: string; siteId: string };
type Order = { id: string; status: WorkshopOrderStatus };
type OrderLine = OrderRepairLine & {
  itemNo: string;
  description: string;
  taskStatus: WorkshopTaskStatus;
};
type Target = {
  lineItemId: string;
  taskId: string;
  costBearer: CostBearer;
  customerSharePct: Prisma.Decimal | null;
};

/**
 * AUT-4582: asking the manufacturer before the repair. The request is filed outside this system, like the
 * claim; same access rule and same audit trail.
 */
@Injectable()
export class WarrantyApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly auditService: AuditService,
    private readonly claims: WarrantyClaimService,
  ) {}

  async list(orderId: string): Promise<WarrantyApprovalResponseDto[]> {
    const { scope, order } = await this.resolveOrder(orderId);
    return this.readAll(this.prisma, scope, order);
  }

  async create(
    orderId: string,
    dto: CreateWarrantyApprovalDto,
  ): Promise<WarrantyApprovalResponseDto> {
    const { scope, order } = await this.resolveOrder(orderId);
    assertOrderOpen(order);
    const askedOn = parseWarrantyClaimDay(
      dto.askedOn ?? toViennaDayString(new Date()),
    );

    return this.prisma.$transaction(async (tx) => {
      const lines = await this.loadOrderLines(tx, scope.tenantId, orderId);
      const requested = [...new Set(dto.lineItemIds)].map((id) =>
        lines.find((line) => line.lineItemId === id),
      );
      if (requested.some((line) => !line)) {
        throw new UnprocessableEntityException({
          code: WARRANTY_APPROVAL_ERROR_CODES.LINE_NOT_ON_ORDER,
          message:
            'Every planned line must be an active labor or part line of this workshop order.',
        });
      }
      const planned = requested as OrderLine[];
      if (dto.previousRequestId) {
        await this.loadRow(tx, scope, orderId, dto.previousRequestId);
      }
      const unselected = lines.filter(
        (line) =>
          !planned.includes(line) &&
          planned.some((own) => own.taskId === line.taskId),
      );
      const total = planned.reduce(
        (sum, line) => sum.plus(line.netAmount),
        new Prisma.Decimal(0),
      );
      const created = await tx.warrantyApprovalRequest.create({
        data: {
          tenant_id: scope.tenantId,
          workshop_order_id: orderId,
          type: dto.type,
          reason: dto.reason,
          planned_lines: planned.map((line) => ({
            lineItemId: line.lineItemId,
            taskId: line.taskId,
            type: line.type,
            itemNo: line.itemNo,
            description: line.description,
            netAmount: line.netAmount.toFixed(2),
          })),
          excluded_line_ids: unselected.map((line) => line.lineItemId),
          planned_amount_net:
            dto.plannedAmountNet !== undefined
              ? new Prisma.Decimal(dto.plannedAmountNet)
              : total,
          asked_on: askedOn,
          previous_request_id: dto.previousRequestId ?? null,
        },
        select: { id: true },
      });
      const after = await this.readOne(tx, scope, order, created.id);
      await this.audit(tx, scope, created.id, AuditLogAction.CREATE, { after });
      return after;
    });
  }

  async answer(
    orderId: string,
    requestId: string,
    dto: AnswerWarrantyApprovalDto,
  ): Promise<WarrantyApprovalResponseDto> {
    const { scope, order } = await this.resolveOrder(orderId);
    const data = answerData(dto);

    return this.prisma.$transaction(async (tx) => {
      const before = await this.readOne(tx, scope, order, requestId);
      // Guarded write: once a claim was copied from the answer, the answer is fixed.
      const result = await tx.warrantyApprovalRequest.updateMany({
        where: {
          id: requestId,
          tenant_id: scope.tenantId,
          workshop_order_id: orderId,
          claims: { none: {} },
        },
        data,
      });
      if (result.count !== 1) throw claimExists();
      const after = await this.readOne(tx, scope, order, requestId);
      await this.audit(tx, scope, requestId, AuditLogAction.UPDATE, {
        before,
        after,
      });
      return after;
    });
  }

  /**
   * Puts the payer on the order lines, so nobody types them again: the approved shares as goodwill shares, or
   * after a refusal the planned lines to the customer or the dealer.
   */
  async apply(
    orderId: string,
    requestId: string,
    dto: ApplyWarrantyApprovalDto,
  ): Promise<WarrantyApprovalResponseDto> {
    const { scope, order } = await this.resolveOrder(orderId);
    assertOrderOpen(order);

    return this.prisma.$transaction(async (tx) => {
      const row = await this.loadRow(tx, scope, orderId, requestId);
      await this.assertNotReplaced(tx, scope, requestId);
      const lines = await this.loadOrderLines(tx, scope.tenantId, orderId);
      const targets = applyTargets(row, lines, dto.restPayer);
      // Repricing changes what a share is worked out from, so the shares are settled on the new prices.
      let applied = targets;
      let changed = targets;
      let kept = new Set<string>();
      while (changed.length > 0) {
        await this.applyToOrder(tx, { ...scope, orderId }, changed, kept);
        const next = applyTargets(
          row,
          await this.loadOrderLines(tx, scope.tenantId, orderId),
          dto.restPayer,
        );
        changed = changedShares(applied, next);
        kept = keptAtShopPrice(applied, changed);
        const written = new Map(changed.map((t) => [t.lineItemId, t]));
        applied = applied.map((t) => written.get(t.lineItemId) ?? t);
      }
      const after = await this.readOne(tx, scope, order, requestId);
      await this.audit(tx, scope, requestId, AuditLogAction.UPDATE, {
        after: { ...after, appliedRestPayer: dto.restPayer },
      });
      return after;
    });
  }

  /** The claim starts as a copy of the approved request with the lines of the finished repair tasks. */
  async createClaim(
    orderId: string,
    requestId: string,
  ): Promise<WarrantyClaimResponse> {
    const { scope } = await this.resolveOrder(orderId);
    const row = await this.loadRow(this.prisma, scope, orderId, requestId);
    await this.assertNotReplaced(this.prisma, scope, requestId);
    if (!isApprovedStatus(row.status)) {
      throw new ConflictException({
        code: WARRANTY_APPROVAL_ERROR_CODES.NOT_APPROVED,
        message: 'Only an approved request can become a claim.',
      });
    }
    const openClaim = await this.prisma.warrantyClaim.findFirst({
      where: {
        tenant_id: scope.tenantId,
        approval_request_id: requestId,
        status: { not: WarrantyClaimStatus.CLOSED },
      },
      select: { id: true },
    });
    if (openClaim) throw claimExists();

    const lines = await this.loadOrderLines(
      this.prisma,
      scope.tenantId,
      orderId,
    );
    const done = repairLinesOf(row, lines).filter(
      (line) =>
        lines.find((own) => own.lineItemId === line.lineItemId)?.taskStatus ===
        WorkshopTaskStatus.DONE,
    );
    if (done.length === 0) {
      throw new UnprocessableEntityException({
        code: WARRANTY_APPROVAL_ERROR_CODES.NO_DONE_LINES,
        message: 'Finish the repair task before you make the claim.',
      });
    }
    const doneIds = new Set(done.map((line) => line.lineItemId));
    const claimed = proposalOf(row, lines)
      .lines.filter((line) => doneIds.has(line.lineItemId))
      .reduce(
        (sum, line) => sum.plus(line.manufacturerNet),
        new Prisma.Decimal(0),
      );
    return this.claims.create(
      orderId,
      {
        type: row.type,
        complaint: row.reason,
        claimedAmountNet: claimed.toNumber(),
        lineItemIds: [...doneIds],
      },
      {
        approvalRequestId: requestId,
        externalReference: row.approval_number,
      },
    );
  }

  private async applyToOrder(
    tx: Prisma.TransactionClient,
    scope: Scope & { orderId: string },
    targets: Target[],
    kept: ReadonlySet<string>,
  ): Promise<void> {
    await assertSplitInvoicingAllowedFor(
      tx,
      scope.tenantId,
      targets.map((target) => target.costBearer),
    );
    for (const taskId of new Set(targets.map((target) => target.taskId))) {
      await this.applyToTask(
        tx,
        scope,
        taskId,
        targets.filter((target) => target.taskId === taskId),
        kept,
      );
    }
    await syncPayerLaborRates(tx, scope);
  }

  private async applyToTask(
    tx: Prisma.TransactionClient,
    scope: Scope & { orderId: string },
    taskId: string,
    targets: Target[],
    kept: ReadonlySet<string>,
  ): Promise<void> {
    const task = await tx.workshopTask.findFirst({
      where: { id: taskId, tenant_id: scope.tenantId },
      select: { line_items_version: true },
    });
    await incrementTaskLineItemsVersion({
      tx,
      tenantId: scope.tenantId,
      siteId: scope.siteId,
      taskId,
      expectedLineItemsVersion: task?.line_items_version ?? 0,
    });
    // A line on an issued invoice keeps its payer (AUT-4050).
    await guardBilledLines(tx, scope.tenantId, taskId, async () => {
      const former = await pricingBearers(tx, { ...scope, taskId });
      for (const target of targets) {
        await tx.workshopTaskLineItem.updateMany({
          where: {
            id: target.lineItemId,
            tenant_id: scope.tenantId,
            workshop_task_id: taskId,
          },
          data: {
            cost_bearer: target.costBearer,
            customer_share_pct: target.customerSharePct,
          },
        });
      }
      await repriceApprovedLines(
        tx,
        { ...scope, taskId },
        targets.map((target) => target.lineItemId),
        former,
        kept,
      );
    });
  }

  /** A request that an approved follow-up replaced changes no payer and makes no claim. */
  private async assertNotReplaced(
    db: Prisma.TransactionClient | PrismaService,
    scope: Scope,
    requestId: string,
  ): Promise<void> {
    const followUps = await db.warrantyApprovalRequest.findMany({
      where: { tenant_id: scope.tenantId, previous_request_id: requestId },
      select: { status: true, previous_request_id: true },
    });
    if (supersededIds(followUps).has(requestId)) {
      throw new ConflictException({
        code: WARRANTY_APPROVAL_ERROR_CODES.REPLACED,
        message: 'A newer approval replaced this request.',
      });
    }
  }

  private async resolveOrder(
    orderId: string,
  ): Promise<{ scope: Scope; order: Order }> {
    assertWarrantyClaimAccess(this.tenantContext);
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { id: true, status: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    return { scope: { tenantId, siteId }, order };
  }

  private async loadRow(
    db: Prisma.TransactionClient | PrismaService,
    scope: Scope,
    orderId: string,
    requestId: string,
  ): Promise<WarrantyApprovalRow> {
    const row = await db.warrantyApprovalRequest.findFirst({
      where: {
        id: requestId,
        tenant_id: scope.tenantId,
        workshop_order_id: orderId,
      },
      include: claimsInclude(scope.tenantId),
    });
    if (!row) {
      throw new NotFoundException(`Approval request ${requestId} not found`);
    }
    return row;
  }

  private async readAll(
    db: Prisma.TransactionClient | PrismaService,
    scope: Scope,
    order: Order,
  ): Promise<WarrantyApprovalResponseDto[]> {
    const rows = await db.warrantyApprovalRequest.findMany({
      where: { tenant_id: scope.tenantId, workshop_order_id: order.id },
      include: claimsInclude(scope.tenantId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (rows.length === 0) return [];
    const orderLines = await this.loadOrderLines(db, scope.tenantId, order.id);
    const superseded = supersededIds(rows);
    const today = toViennaDayString(new Date());
    return rows.map((row) =>
      toWarrantyApprovalResponse(row, {
        orderStatus: order.status,
        orderLines,
        superseded: superseded.has(row.id),
        today,
      }),
    );
  }

  private async readOne(
    db: Prisma.TransactionClient,
    scope: Scope,
    order: Order,
    requestId: string,
  ): Promise<WarrantyApprovalResponseDto> {
    const found = (await this.readAll(db, scope, order)).find(
      (request) => request.id === requestId,
    );
    if (!found) {
      throw new NotFoundException(`Approval request ${requestId} not found`);
    }
    return found;
  }

  /** Labor and part lines of the order; cancelled part lines are no work. */
  private async loadOrderLines(
    db: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    orderId: string,
  ): Promise<OrderLine[]> {
    const items = await db.workshopTaskLineItem.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task: { tenant_id: tenantId, workshop_order_id: orderId },
      },
      select: {
        id: true,
        workshop_task_id: true,
        type: true,
        item_no: true,
        description: true,
        quantity: true,
        unit_price: true,
        line_discount_type: true,
        line_discount_value: true,
        part_execution_status: true,
        workshop_task: { select: { status: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return items
      .filter(
        (item) =>
          item.part_execution_status !==
          WorkshopPartLineExecutionStatus.CANCELLED,
      )
      .map((item) => ({
        lineItemId: item.id,
        taskId: item.workshop_task_id,
        type: item.type,
        itemNo: item.item_no,
        description: item.description,
        taskStatus: item.workshop_task.status,
        netAmount: discountedLineNet(item).toDecimalPlaces(2),
      }));
  }

  private async audit(
    tx: Prisma.TransactionClient,
    scope: Scope,
    entityId: string,
    action: AuditLogAction,
    state: { before?: object; after: object },
  ): Promise<void> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const actor = authUser?.userId
      ? await tx.user.findFirst({
          where: {
            firebaseUid: authUser.userId,
            active_tenant_id: scope.tenantId,
          },
          select: { id: true },
        })
      : null;
    await this.auditService.recordTenantMutation(
      {
        entityType: ENTITY_TYPE,
        entityId,
        action,
        actorUserId: actor?.id,
        source: 'API',
        ...state,
      },
      tx,
    );
  }
}

function claimsInclude(tenantId: string) {
  return {
    claims: {
      where: { tenant_id: tenantId },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    },
  } satisfies Prisma.WarrantyApprovalRequestInclude;
}

function assertOrderOpen(order: Order): void {
  if (isOrderSettled(order.status)) {
    throw new ConflictException({
      code: WARRANTY_APPROVAL_ERROR_CODES.ORDER_CLOSED,
      message: 'The order is billed or cancelled.',
    });
  }
}

function claimExists(): ConflictException {
  return new ConflictException({
    code: WARRANTY_APPROVAL_ERROR_CODES.CLAIM_EXISTS,
    message: 'A claim was already made from this request.',
  });
}

function decimalOrNull(
  value: number | null | undefined,
): Prisma.Decimal | null {
  return value == null ? null : new Prisma.Decimal(value);
}

/** A refusal keeps only the number; an approval needs number, validity and both shares. */
function answerData(dto: AnswerWarrantyApprovalDto) {
  const approvalNumber = dto.approvalNumber?.trim() || null;
  const answered = { status: dto.status, answered_at: new Date() };
  if (dto.status === WarrantyApprovalStatus.REFUSED) {
    return {
      ...answered,
      approval_number: approvalNumber,
      valid_until: null,
      parts_share_pct: null,
      labor_share_pct: null,
      max_amount_net: null,
    };
  }
  if (
    !approvalNumber ||
    !dto.validUntil ||
    dto.partsSharePct == null ||
    dto.laborSharePct == null
  ) {
    throw new UnprocessableEntityException({
      code: WARRANTY_APPROVAL_ERROR_CODES.ANSWER_INCOMPLETE,
      message:
        'An approval needs the number, the last valid day and both shares.',
    });
  }
  return {
    ...answered,
    approval_number: approvalNumber,
    valid_until: parseWarrantyClaimDay(dto.validUntil),
    parts_share_pct: decimalOrNull(dto.partsSharePct),
    labor_share_pct: decimalOrNull(dto.laborSharePct),
    max_amount_net: decimalOrNull(dto.maxAmountNet),
  };
}

/** Which order lines get which payer. */
function applyTargets(
  row: WarrantyApprovalRow,
  lines: OrderLine[],
  restPayer: ApplyWarrantyApprovalDto['restPayer'],
): Target[] {
  if (row.status === WarrantyApprovalStatus.ASKED) {
    throw new ConflictException({
      code: WARRANTY_APPROVAL_ERROR_CODES.NOT_ANSWERED,
      message: 'Enter the answer of the manufacturer first.',
    });
  }
  if (row.status === WarrantyApprovalStatus.REFUSED) {
    const plannedIds = new Set(
      plannedLinesOf(row).map((line) => line.lineItemId),
    );
    const costBearer =
      restPayer === 'DEALER' ? CostBearer.INTERNAL : CostBearer.CUSTOMER;
    return lines
      .filter((line) => plannedIds.has(line.lineItemId))
      .map((line) => ({
        lineItemId: line.lineItemId,
        taskId: line.taskId,
        costBearer,
        customerSharePct: null,
      }));
  }
  // An approved line is split between manufacturer and customer; a goodwill line cannot name the dealer.
  if (restPayer === 'DEALER') {
    throw new ConflictException({
      code: WARRANTY_APPROVAL_ERROR_CODES.DEALER_NEEDS_REFUSAL,
      message: 'Only a refused request can move its lines to the dealer.',
    });
  }
  const taskOf = new Map(lines.map((line) => [line.lineItemId, line.taskId]));
  return proposalOf(row, lines).lines.map((line) => ({
    lineItemId: line.lineItemId,
    taskId: taskOf.get(line.lineItemId)!,
    ...bearerForCustomerShare(row.type, line.customerSharePct),
  }));
}
