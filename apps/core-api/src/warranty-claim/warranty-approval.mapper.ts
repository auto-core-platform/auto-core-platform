import { Prisma, WorkshopLineItemType } from '@prisma/client';
import type {
  WarrantyApprovalRequest,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  approvalHints,
  isApprovedStatus,
  proposeShares,
  type RepairLine,
  type ShareProposal,
} from './warranty-approval.rules.js';
import type {
  WarrantyApprovalLineResponseDto,
  WarrantyApprovalProposalDto,
  WarrantyApprovalResponseDto,
} from './dto/warranty-approval.dto.js';

export type WarrantyApprovalRow = WarrantyApprovalRequest & {
  claims: Array<{ id: string }>;
};

export type OrderRepairLine = RepairLine & { taskId: string };

export function plannedLinesOf(
  row: Pick<WarrantyApprovalRequest, 'planned_lines'>,
): WarrantyApprovalLineResponseDto[] {
  return row.planned_lines as unknown as WarrantyApprovalLineResponseDto[];
}

/**
 * The repair is every current line of the tasks that hold a planned line, so later extra work counts too.
 * Lines that were already there and left unselected stay out.
 */
export function repairLinesOf(
  row: Pick<WarrantyApprovalRequest, 'planned_lines' | 'excluded_line_ids'>,
  orderLines: OrderRepairLine[],
): OrderRepairLine[] {
  const taskIds = new Set(plannedLinesOf(row).map((line) => line.taskId));
  const excluded = new Set(row.excluded_line_ids);
  return orderLines.filter(
    (line) => taskIds.has(line.taskId) && !excluded.has(line.lineItemId),
  );
}

export function proposalOf(
  row: WarrantyApprovalRequest,
  orderLines: OrderRepairLine[],
): ShareProposal {
  return proposeShares(
    {
      status: row.status,
      partsSharePct: row.parts_share_pct,
      laborSharePct: row.labor_share_pct,
      maxAmountNet: row.max_amount_net,
    },
    repairLinesOf(row, orderLines),
  );
}

function toProposalDto(proposal: ShareProposal): WarrantyApprovalProposalDto {
  const partsNet = proposal.lines
    .filter((line) => line.type === WorkshopLineItemType.PART)
    .reduce(
      (total, line) => total.plus(line.manufacturerNet),
      new Prisma.Decimal(0),
    );
  return {
    workNet: proposal.workNet.toFixed(2),
    manufacturerNet: proposal.manufacturerNet.toFixed(2),
    manufacturerPartsNet: partsNet.toFixed(2),
    manufacturerLaborNet: proposal.manufacturerNet.minus(partsNet).toFixed(2),
    restNet: proposal.restNet.toFixed(2),
    overMaximumNet: proposal.overMaximumNet.toFixed(2),
  };
}

function day(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function toWarrantyApprovalResponse(
  row: WarrantyApprovalRow,
  context: {
    orderStatus: WorkshopOrderStatus;
    orderLines: OrderRepairLine[];
    superseded: boolean;
    today: string;
  },
): WarrantyApprovalResponseDto {
  const proposal = isApprovedStatus(row.status)
    ? proposalOf(row, context.orderLines)
    : null;
  return {
    id: row.id,
    workshopOrderId: row.workshop_order_id,
    type: row.type,
    status: row.status,
    reason: row.reason,
    plannedLines: plannedLinesOf(row),
    plannedAmountNet: row.planned_amount_net.toFixed(2),
    askedOn: day(row.asked_on)!,
    approvalNumber: row.approval_number,
    validUntil: day(row.valid_until),
    partsSharePct: row.parts_share_pct?.toFixed(2) ?? null,
    laborSharePct: row.labor_share_pct?.toFixed(2) ?? null,
    maxAmountNet: row.max_amount_net?.toFixed(2) ?? null,
    previousRequestId: row.previous_request_id,
    claimId: row.claims[0]?.id ?? null,
    superseded: context.superseded,
    coveredLineIds: repairLinesOf(row, context.orderLines).map(
      (line) => line.lineItemId,
    ),
    hints: approvalHints({
      status: row.status,
      orderStatus: context.orderStatus,
      superseded: context.superseded,
      claimed: row.claims.length > 0,
      validUntil: day(row.valid_until),
      today: context.today,
      overMaximum: proposal?.overMaximumNet.gt(0) ?? false,
    }),
    proposal: proposal ? toProposalDto(proposal) : null,
  };
}
