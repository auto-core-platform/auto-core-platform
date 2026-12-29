import {
  AgentPolicyTier,
  AgentProposalStatus,
  Prisma,
  WorkshopEstimateStatus,
  type AgentProposal,
} from '@prisma/client';
import { loadEstimatePricing } from '../workshop/workshop-estimate-pricing.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  buildCurrentEstimateForBaseline,
  collectEstimateSourceLines,
  type EstimatePricing,
  type EstimateSourceLine,
} from '../workshop/workshop-estimate-lines.helpers.js';
import {
  ORDER_LINES_SELECT,
  readOverrunThresholdPct,
} from '../workshop/workshop-estimate-overrun-sync.js';
import { computeWorkshopEstimateOverrun } from '../workshop/workshop-estimate-overrun.helpers.js';
import type { WorkshopEstimateSnapshot } from '../workshop/workshop-estimate-snapshot.js';
import { isDueForExpiry } from '../workshop/workshop-estimate-version-expiry.js';
import { resolveWorkshopLineItemType } from '../workshop/workshop-line-item-type.helpers.js';
import { resolveLineItemFinancials } from './agent-proposal-financials.js';
import {
  isPlainRecord,
  isWorkshopOrderLineAction,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';
import { approvedSnapshot } from '../workshop/workshop-estimate-selection.js';
import type { AgentProposalEstimateImpactDto } from './dto/agent-proposal.dto.js';

/** What the order read needs on top of the card summary: the lines and the estimate versions the customer has. */
export const ORDER_IMPACT_SELECT = {
  tasks: {
    orderBy: ORDER_LINES_SELECT.tasks.orderBy,
    select: { ...ORDER_LINES_SELECT.tasks.select, createdAt: true },
  },
  estimates: {
    select: {
      versions: {
        where: {
          status: {
            in: [WorkshopEstimateStatus.SENT, WorkshopEstimateStatus.APPROVED],
          },
        },
        orderBy: { version: 'desc' },
        select: {
          status: true,
          valid_until: true,
          snapshot: true,
          declined_task_ids: true,
        },
      },
    },
  },
} satisfies Prisma.WorkshopOrderSelect;

export type OrderImpactSource = Prisma.WorkshopOrderGetPayload<{
  select: typeof ORDER_IMPACT_SELECT;
}> & { id: string; site_id: string | null };

type ProposedLine = {
  proposalId: string;
  taskId: string | null;
  approvableHere: boolean;
  line: EstimateSourceLine;
};

function readProposedLine(proposal: AgentProposal): ProposedLine | null {
  const payload = proposal.payload_json;
  if (!isPlainRecord(payload)) return null;
  const raw = isPlainRecord(payload.line_item) ? payload.line_item : payload;
  let money: { quantity: number; unitPrice: number };
  try {
    money = resolveLineItemFinancials(raw);
  } catch {
    return null;
  }
  const taskId = payload.workshop_task_id ?? payload.task_id;
  return {
    proposalId: proposal.id,
    taskId: typeof taskId === 'string' ? taskId : null,
    approvableHere: proposal.tier !== AgentPolicyTier.HUMAN_ONLY,
    line: {
      id: `proposal:${proposal.id}`,
      type: resolveWorkshopLineItemType(
        typeof raw.type === 'string' ? raw.type : '',
      ),
      item_no: typeof raw.item_no === 'string' ? raw.item_no : 'MISC',
      description: typeof raw.description === 'string' ? raw.description : '',
      quantity: new Prisma.Decimal(money.quantity),
      unit_price: new Prisma.Decimal(money.unitPrice),
      // The database sets the rate when the line is written; until then the standard rate.
      line_discount_type: null,
      line_discount_value: null,
      tax_rate: null,
      part_execution_status: null,
      package_version_id: null,
    },
  };
}

/** Open line proposals per order id. */
function pendingLinesByOrder(
  proposals: readonly AgentProposal[],
): Map<string, ProposedLine[]> {
  const byOrder = new Map<string, ProposedLine[]>();
  for (const proposal of proposals) {
    if (
      proposal.status !== AgentProposalStatus.PENDING ||
      !isWorkshopOrderLineAction(proposal.action_type)
    ) {
      continue;
    }
    const orderId = resolveWorkshopOrderId(
      proposal.action_type,
      (proposal.payload_json ?? {}) as Record<string, unknown>,
    );
    const line = orderId ? readProposedLine(proposal) : null;
    if (!orderId || !line) continue;
    byOrder.set(orderId, [...(byOrder.get(orderId) ?? []), line]);
  }
  return byOrder;
}

const normalized = (value: string) =>
  value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');

/** Same description, or the same real item number (`MISC` is the placeholder for "none"). */
function isSameLine(
  existing: Pick<EstimateSourceLine, 'description' | 'item_no'>,
  proposed: EstimateSourceLine,
): boolean {
  const description = normalized(proposed.description);
  if (description && normalized(existing.description) === description) {
    return true;
  }
  const itemNo = normalized(proposed.item_no);
  return (
    itemNo !== '' &&
    itemNo !== 'misc' &&
    normalized(existing.item_no) === itemNo
  );
}

function duplicateProposalIds(
  order: OrderImpactSource,
  lines: readonly ProposedLine[],
): string[] {
  const existing = order.tasks
    .flatMap((task) => task.line_items)
    .filter((line) => line.part_execution_status !== 'CANCELLED');
  return lines
    .filter((proposed) =>
      existing.some((line) => isSameLine(line, proposed.line)),
    )
    .map((proposed) => proposed.proposalId);
}

/** The order's lines with the proposed ones added to the task the executor would write them to. */
function tasksWithProposedLines(
  order: OrderImpactSource,
  lines: readonly ProposedLine[],
) {
  const firstTask = [...order.tasks].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  )[0];
  const added = lines.filter((line) => line.approvableHere);
  const targetOf = (line: ProposedLine) => line.taskId ?? firstTask?.id ?? null;
  const tasks = order.tasks.map((task) => ({
    cost_bearer: task.cost_bearer,
    line_items: [
      ...task.line_items,
      ...added
        .filter((line) => targetOf(line) === task.id)
        .map((line) => line.line),
    ],
  }));
  // An order without a task gets a "General Service" task on approval.
  const orphans = added.filter((line) => targetOf(line) === null);
  return orphans.length === 0
    ? tasks
    : [
        ...tasks,
        { cost_bearer: null, line_items: orphans.map((line) => line.line) },
      ];
}

/** The newest version the customer was sent or has approved; an overdue sent one is expired. */
function customerVersion(order: OrderImpactSource, now: Date) {
  return (
    order.estimates[0]?.versions.find(
      (version) => !isDueForExpiry(version, now),
    ) ?? null
  );
}

type CustomerVersion = NonNullable<ReturnType<typeof customerVersion>>;

function estimateImpact(
  order: OrderImpactSource,
  lines: readonly ProposedLine[],
  version: CustomerVersion,
  pricing: EstimatePricing,
  thresholdPct: string | null,
): AgentProposalEstimateImpactDto {
  // AUT-3886: measured against what the customer approved, not against what was sent.
  const snapshot = approvedSnapshot(
    version.snapshot as unknown as WorkshopEstimateSnapshot,
    version.declined_task_ids,
  );
  const current = buildCurrentEstimateForBaseline(
    collectEstimateSourceLines(tasksWithProposedLines(order, lines)),
    snapshot,
    pricing,
  );
  const approved = version.status === WorkshopEstimateStatus.APPROVED;
  const overrun =
    approved && thresholdPct !== null
      ? computeWorkshopEstimateOverrun({
          approved: {
            total_gross: snapshot.totals.total_gross,
            lines: snapshot.lines,
          },
          currentLines: current.lines,
          currentTotalGross: current.totalGross,
          thresholdPct,
        })
      : null;
  return {
    status: approved ? 'APPROVED' : 'SENT',
    estimate_gross: snapshot.totals.total_gross,
    new_gross: current.totalGross,
    over_threshold: overrun?.total_over_threshold ?? false,
  };
}

type ImpactCandidate = {
  order: OrderImpactSource;
  lines: ProposedLine[];
  version: CustomerVersion;
  siteId: string;
};

/** The tenant threshold is read once, the pricing settings once per site, however many orders there are. */
async function estimateImpacts(
  prisma: PrismaService,
  tenantId: string,
  candidates: readonly ImpactCandidate[],
): Promise<Map<string, AgentProposalEstimateImpactDto>> {
  const thresholdPct = candidates.some(
    ({ version }) => version.status === WorkshopEstimateStatus.APPROVED,
  )
    ? await readOverrunThresholdPct(prisma, tenantId)
    : null;
  const pricingBySite = new Map<string, EstimatePricing>();
  for (const siteId of new Set(candidates.map(({ siteId }) => siteId))) {
    pricingBySite.set(
      siteId,
      await loadEstimatePricing(prisma, tenantId, siteId),
    );
  }
  return new Map(
    candidates.map(({ order, lines, version, siteId }) => [
      order.id,
      estimateImpact(
        order,
        lines,
        version,
        pricingBySite.get(siteId)!,
        thresholdPct,
      ),
    ]),
  );
}

/**
 * What approving the open line proposals does to each order (AUT-2802): the estimate the customer has against the new
 * total, and which proposed lines the order already holds. Read only.
 */
export async function loadOrderImpacts(
  prisma: PrismaService,
  tenantId: string,
  orders: readonly OrderImpactSource[],
  proposals: readonly AgentProposal[],
): Promise<{
  estimates: Map<string, AgentProposalEstimateImpactDto>;
  duplicates: Set<string>;
}> {
  const duplicates = new Set<string>();
  const candidates: ImpactCandidate[] = [];
  const pending = pendingLinesByOrder(proposals);
  const now = new Date();
  for (const order of orders) {
    const lines = pending.get(order.id);
    if (!lines) continue;
    for (const id of duplicateProposalIds(order, lines)) duplicates.add(id);
    const version = customerVersion(order, now);
    if (version?.snapshot && order.site_id) {
      candidates.push({ order, lines, version, siteId: order.site_id });
    }
  }
  const estimates = await estimateImpacts(prisma, tenantId, candidates);
  return { estimates, duplicates };
}
