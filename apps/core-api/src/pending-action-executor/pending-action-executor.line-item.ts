import {
  BadRequestException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PriceSource, Prisma, WorkshopLineItemType } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  awToHours,
  loadTenantAwMinutes,
  resolveAwMinutes,
} from '../labor/labor-aw-hours.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import { syncWorkshopEstimateOverrunAfterWrite } from '../workshop/workshop-estimate-overrun-sync.js';
import {
  partExecutionStatusForNewLine,
  resolveWorkshopLineItemType,
} from '../workshop/workshop-line-item-type.helpers.js';
import { assertOrderLineSumWithinCapAfterAdd } from '../workshop/workshop-line-total-cap.js';
import { defaultTaskBearerFields } from '../workshop/workshop-cost-bearer.helpers.js';
import { assertOrderEditable } from '../workshop/workshop-order.helpers.js';
import { lockAllTasksOfOrder } from '../workshop/workshop-order-tasks-lock.js';
import { proposeLineItemInputSchema } from '../mcp/mcp-tool-schemas.js';
import type { AgentPolicyEvaluateContext } from '../agent-policy/agent-policy.types.js';
import {
  asRecord,
  StaleProposalTargetException,
} from './pending-action-executor.util.js';
import { assertNewLineNotBilled } from '../workshop/workshop-billed-lines.js';

export function proposeLinePolicyContext(
  input: unknown,
): AgentPolicyEvaluateContext {
  const parsed = proposeLineItemInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException('Invalid proposed line item payload');
  }
  return {
    amount_eur:
      (parsed.data.line_item.quantity *
        parsed.data.line_item.unit_price_cents) /
      100,
  };
}

/** A proposed line changes the estimate lines, so an overrun is recorded once it is written (AUT-355). */
export async function addLineItem(
  deps: {
    prisma: PrismaService;
    tenantContext: TenantContextService;
    siteContext: SiteContextService;
  },
  input: unknown,
  validatedLine?: Record<string, unknown>,
): Promise<unknown> {
  const result = await addLineItemWithoutSync(deps, input, validatedLine);
  const record = asRecord(input);
  const orderId =
    typeof record.workshop_order_id === 'string'
      ? record.workshop_order_id
      : typeof record.order_id === 'string'
        ? record.order_id
        : null;
  if (orderId) {
    await syncWorkshopEstimateOverrunAfterWrite(
      deps.prisma,
      deps.siteContext,
      await deps.tenantContext.getTenantId(),
      orderId,
    );
  }
  return result;
}

export async function addProposedLineItem(
  deps: {
    prisma: PrismaService;
    tenantContext: TenantContextService;
    siteContext: SiteContextService;
  },
  input: unknown,
): Promise<unknown> {
  const parsed = proposeLineItemInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException('Invalid proposed line item payload');
  }
  return addLineItem(deps, input, parsed.data.line_item);
}

function proposedLinePricing(line: Record<string, unknown>): {
  quantity: number;
  unitPrice: number;
} {
  const unitPrice =
    line.unit_price_cents !== undefined
      ? Number(line.unit_price_cents) / 100
      : Number(line.unit_price ?? line.unitPrice ?? 0);
  return { quantity: Number(line.quantity ?? 1), unitPrice };
}

/** AUT-4352: a proposed line carrying its operation's fixed price is stored as a fixed-price line. */
export async function fixedPriceColumns(
  prisma: PrismaService,
  tenantId: string,
  vehicleId: string | null,
  laborOperationId: string | null,
  unitPrice: number | string,
) {
  if (!laborOperationId) return {};
  const operation = await prisma.laborOperation.findFirst({
    where: { id: laborOperationId, tenant_id: tenantId },
    select: { fixed_price_net: true, standard_aw: true },
  });
  if (!operation?.fixed_price_net?.equals(unitPrice)) return {};
  // The operation stores AW units, the line hours per unit.
  const awMinutes = await resolveAwMinutes(
    prisma,
    tenantId,
    vehicleId,
    await loadTenantAwMinutes(prisma, tenantId),
  );
  return {
    is_fixed_price: true,
    standard_aw: awToHours(operation.standard_aw, awMinutes),
  };
}

export async function addLineItemWithoutSync(
  deps: {
    prisma: PrismaService;
    tenantContext: TenantContextService;
    siteContext: SiteContextService;
  },
  input: unknown,
  validatedLine?: Record<string, unknown>,
): Promise<unknown> {
  const { prisma, tenantContext, siteContext } = deps;
  const record = asRecord(input);
  const parsed = proposeLineItemInputSchema.safeParse(input);
  const line: Record<string, unknown> =
    validatedLine ??
    (parsed.success
      ? parsed.data.line_item
      : asRecord(record.line_item ?? record));
  const [tenantId, siteId] = await Promise.all([
    tenantContext.getTenantId(),
    siteContext.getSiteId(),
  ]);
  const orderId =
    typeof record.workshop_order_id === 'string'
      ? record.workshop_order_id
      : typeof record.order_id === 'string'
        ? record.order_id
        : '';
  const payloadSiteId = record.site_id ?? record.siteId;
  if (
    payloadSiteId !== undefined &&
    payloadSiteId !== null &&
    typeof payloadSiteId !== 'string'
  ) {
    throw new BadRequestException('Action payload site must be a string');
  }
  if (payloadSiteId && payloadSiteId !== siteId) {
    throw new BadRequestException(
      `Action payload site (${payloadSiteId}) does not match caller authorized site (${siteId})`,
    );
  }
  // Before the site row, which a parts receipt or billing takes while it holds a task.
  await lockAllTasksOfOrder(prisma, { tenantId, orderId });
  const callerSite = await prisma.site.updateMany({
    where: { id: siteId, tenant_id: tenantId, is_active: true },
    data: { is_active: true },
  });
  if (callerSite.count !== 1) {
    throw new UnprocessableEntityException(
      'The active site is no longer available',
    );
  }
  const order = await prisma.workshopOrder.findFirst({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: siteId,
    },
    include: {
      tasks: {
        where: {
          tenant_id: tenantId,
          workshop_order: { tenant_id: tenantId, site_id: siteId },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!order)
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  assertOrderEditable(order);

  const taskId = (record.workshop_task_id ?? record.task_id) as
    string | undefined;
  let task = taskId
    ? order.tasks.find((candidate) => candidate.id === taskId)
    : order.tasks[0];
  if (!task && taskId) {
    throw new StaleProposalTargetException();
  }
  if (!task) {
    task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'General Service',
        ...(await defaultTaskBearerFields(
          prisma,
          tenantId,
          order.default_cost_bearer,
        )),
      },
    });
  }
  const { quantity, unitPrice } = proposedLinePricing(line);
  await assertOrderLineSumWithinCapAfterAdd(prisma, {
    tenantId,
    siteId,
    orderId,
    added: [{ quantity, unit_price: unitPrice }],
  });
  // add_line only adds: lines added meanwhile must not fail it, so the
  // optimistic lock is not applied; the version is bumped unconditionally.
  const bumped = await prisma.workshopTask.updateMany({
    where: {
      id: task.id,
      tenant_id: tenantId,
      workshop_order: { site_id: siteId },
    },
    data: { line_items_version: { increment: 1 } },
  });
  if (bumped.count !== 1) {
    throw new StaleProposalTargetException();
  }
  await assertNewLineNotBilled(prisma, tenantId, task.id);
  const lineType = resolveWorkshopLineItemType(String(line.type));
  const isLabor = lineType === WorkshopLineItemType.LABOR;
  const laborOperationId = isLabor
    ? ((line.labor_operation_id as string | undefined) ?? null)
    : null;
  const created = await prisma.workshopTaskLineItem.create({
    data: {
      tenant_id: tenantId,
      workshop_task_id: task.id,
      type: lineType,
      part_execution_status: partExecutionStatusForNewLine(lineType),
      item_no: typeof line.item_no === 'string' ? line.item_no : 'MISC',
      description:
        typeof line.description === 'string'
          ? line.description
          : 'Proposed line item',
      quantity: new Prisma.Decimal(quantity),
      unit_price: new Prisma.Decimal(unitPrice),
      // AUT-4354: the approved proposal's price is kept as it is.
      price_source: PriceSource.MANUAL,
      labor_operation_id: laborOperationId,
      ...(await fixedPriceColumns(
        prisma,
        tenantId,
        order.vehicle_id,
        laborOperationId,
        unitPrice,
      )),
    },
    select: { id: true },
  });
  return { id: created.id, entityId: created.id };
}
