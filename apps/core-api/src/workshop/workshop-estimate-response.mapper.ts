import type { Prisma } from '@prisma/client';
import {
  PERSON_NAME_USER_SELECT,
  personName,
  personNameUserSelect,
} from '../common/format/person-name.js';
import type {
  WorkshopEstimateApprovalDto,
  WorkshopEstimateDraftPreviewDto,
  WorkshopEstimateOverrunWarningDto,
  WorkshopEstimateResponseDto,
  WorkshopEstimateRevokedApprovalDto,
  WorkshopEstimateSnapshotDto,
  WorkshopEstimateVersionDetailDto,
  WorkshopEstimateVersionSummaryDto,
} from './dto/workshop-estimate-response.dto.js';
import type {
  EstimateCustomerSendBlocker,
  WorkshopEstimateLine,
} from './workshop-estimate-lines.helpers.js';
import { estimateTaskChoices } from './workshop-estimate-selection.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';
import type { EstimateListDeviation } from './workshop-estimate-list-deviation.js';
import type { WorkshopEstimateOverrunView } from './workshop-estimate-overrun-tracking.helpers.js';

function actorName(
  user: { firstName: string | null; lastName: string | null } | null,
): string | null {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

/** The decision of a version. The evidence fields that stay server-side (IP address, user agent) are not selected. */
export function workshopEstimateApprovalSelect(tenantId: string) {
  return {
    id: true,
    channel: true,
    decision: true,
    decided_at: true,
    amount_quoted_gross: true,
    customer_reaction: true,
    note: true,
    recorded_by_user_id: true,
    decline_reason: true,
    decline_comment: true,
    recorded_by_user: { select: personNameUserSelect(tenantId) },
    typed_full_name: true,
    createdAt: true,
    tenant_id: true,
    without_send: true,
    revoked_at: true,
    revoke_reason: true,
    revoked_by_customer: true,
    revoked_by_user: { select: { firstName: true, lastName: true } },
  } satisfies Prisma.WorkshopEstimateApprovalSelect;
}

export function workshopEstimateVersionSummarySelect(tenantId: string) {
  return {
    id: true,
    version: true,
    status: true,
    sent_at: true,
    sent_channel: true,
    valid_from: true,
    valid_until: true,
    total_net: true,
    total_tax: true,
    total_gross: true,
    declined_task_ids: true,
    approved_total_gross: true,
    snapshot_sha256: true,
    legal_text_version: true,
    retain_until: true,
    legal_hold: true,
    pdf_generated_at: true,
    pdf_generation_error: true,
    approvals: {
      select: workshopEstimateApprovalSelect(tenantId),
      orderBy: { decided_at: 'desc' },
    },
    customer_questions: {
      select: { id: true, text: true, created_at: true },
      orderBy: { created_at: 'asc' },
    },
  } satisfies Prisma.WorkshopEstimateVersionSelect;
}

/** @deprecated Prefer `workshopEstimateApprovalSelect(tenantId)` so nested employee reads are filtered by tenant. */
export const WORKSHOP_ESTIMATE_APPROVAL_SELECT = {
  id: true,
  channel: true,
  decision: true,
  decided_at: true,
  amount_quoted_gross: true,
  customer_reaction: true,
  note: true,
  recorded_by_user_id: true,
  decline_reason: true,
  decline_comment: true,
  recorded_by_user: { select: PERSON_NAME_USER_SELECT },
  typed_full_name: true,
  createdAt: true,
  tenant_id: true,
  without_send: true,
  revoked_at: true,
  revoke_reason: true,
  revoked_by_customer: true,
  revoked_by_user: { select: { firstName: true, lastName: true } },
} satisfies Prisma.WorkshopEstimateApprovalSelect;

/** @deprecated Prefer `workshopEstimateVersionSummarySelect(tenantId)` so nested employee reads are filtered by tenant. */
export const WORKSHOP_ESTIMATE_VERSION_SUMMARY_SELECT = {
  id: true,
  version: true,
  status: true,
  sent_at: true,
  sent_channel: true,
  valid_from: true,
  valid_until: true,
  total_net: true,
  total_tax: true,
  total_gross: true,
  declined_task_ids: true,
  approved_total_gross: true,
  snapshot_sha256: true,
  legal_text_version: true,
  retain_until: true,
  legal_hold: true,
  pdf_generated_at: true,
  pdf_generation_error: true,
  approvals: {
    select: WORKSHOP_ESTIMATE_APPROVAL_SELECT,
    orderBy: { decided_at: 'desc' },
  },
  customer_questions: {
    select: { id: true, text: true, created_at: true },
    orderBy: { created_at: 'asc' },
  },
} satisfies Prisma.WorkshopEstimateVersionSelect;

export type WorkshopEstimateApprovalRow =
  Prisma.WorkshopEstimateApprovalGetPayload<{
    select: ReturnType<typeof workshopEstimateApprovalSelect>;
  }>;

export type WorkshopEstimateVersionSummaryRow =
  Prisma.WorkshopEstimateVersionGetPayload<{
    select: ReturnType<typeof workshopEstimateVersionSummarySelect>;
  }>;

type Totals = {
  total_net: string;
  total_tax: string;
  total_gross: string;
  rounding_amount?: string;
  tax_breakdown: Array<{
    rate: string;
    net: string;
    tax: string;
    gross: string;
  }>;
};

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toMoney(value: Prisma.Decimal | null): string | null {
  return value ? value.toFixed(2) : null;
}

/** The decision of a version. A link decision carries the version total, since its amount is not stored apart. */
function toWorkshopEstimateApprovalDto(
  approval: WorkshopEstimateApprovalRow | undefined,
  totalGross: Prisma.Decimal | null,
): WorkshopEstimateApprovalDto | null {
  if (!approval) {
    return null;
  }
  return {
    id: approval.id,
    channel: approval.channel,
    decision: approval.decision,
    decided_at: approval.decided_at.toISOString(),
    amount_quoted_gross: toMoney(approval.amount_quoted_gross ?? totalGross),
    customer_reaction: approval.customer_reaction,
    note: approval.note,
    recorded_by_user_id: approval.recorded_by_user_id,
    recorded_by_name: approval.recorded_by_user
      ? personName(approval.recorded_by_user, approval.tenant_id)
      : null,
    recorded_at: approval.createdAt.toISOString(),
    customer_name: approval.typed_full_name,
    without_send: approval.without_send,
    decline_reason: approval.decline_reason,
    decline_comment: approval.decline_comment,
  };
}

function toRevokedApprovalDtos(
  approvals: WorkshopEstimateApprovalRow[],
): WorkshopEstimateRevokedApprovalDto[] {
  return approvals
    .flatMap((row) => (row.revoked_at ? [{ ...row, at: row.revoked_at }] : []))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((row) => ({
      id: row.id,
      channel: row.channel,
      decision: row.decision,
      decided_at: row.decided_at.toISOString(),
      revoked_at: row.at.toISOString(),
      revoked_by_name: actorName(row.revoked_by_user),
      revoke_reason: row.revoke_reason ?? '',
      revoked_by_customer: row.revoked_by_customer,
    }));
}

export function toWorkshopEstimateVersionSummaryDto(
  row: WorkshopEstimateVersionSummaryRow,
): WorkshopEstimateVersionSummaryDto {
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    sent_at: toIso(row.sent_at),
    sent_channel: row.sent_channel,
    valid_from: toIso(row.valid_from),
    valid_until: toIso(row.valid_until),
    total_net: toMoney(row.total_net),
    total_tax: toMoney(row.total_tax),
    total_gross: toMoney(row.total_gross),
    approved_total_gross: toMoney(row.approved_total_gross),
    snapshot_sha256: row.snapshot_sha256,
    legal_text_version: row.legal_text_version,
    retain_until: toIso(row.retain_until),
    legal_hold: row.legal_hold,
    pdf_generated_at: toIso(row.pdf_generated_at),
    pdf_generation_error: row.pdf_generation_error,
    approval: toWorkshopEstimateApprovalDto(
      row.approvals.find((approval) => !approval.revoked_at),
      row.total_gross,
    ),
    revoked_approvals: toRevokedApprovalDtos(row.approvals),
    customer_questions: row.customer_questions.map((question) => ({
      id: question.id,
      text: question.text,
      asked_at: question.created_at.toISOString(),
    })),
  };
}

export function toWorkshopEstimateOverrunDto(
  warning: WorkshopEstimateOverrunView | null,
): WorkshopEstimateOverrunWarningDto | null {
  return warning;
}

export function toWorkshopEstimateDto(params: {
  estimate: {
    id: string;
    workshop_order_id: string;
    estimate_number: string;
    year: number;
    createdAt: Date;
    versions: WorkshopEstimateVersionSummaryRow[];
  };
  overrun: WorkshopEstimateOverrunView | null;
  /** AUT-3878: set when the order differs from the sent version waiting for the customer. */
  changedSinceSend?: {
    versionId: string;
    current_total_gross: string;
  } | null;
  sendEnabled: boolean;
  intakeQuestionRequired: boolean;
  remoteLinkBlocked: boolean;
  thresholdPct: string;
  liveTotalGross: string;
  customerSendBlockers: EstimateCustomerSendBlocker[];
  deviation?: Pick<
    EstimateListDeviation,
    'current_total_gross' | 'deviation_pct' | 'deviates'
  >;
}): WorkshopEstimateResponseDto {
  return {
    id: params.estimate.id,
    workshop_order_id: params.estimate.workshop_order_id,
    estimate_number: params.estimate.estimate_number,
    year: params.estimate.year,
    created_at: params.estimate.createdAt.toISOString(),
    versions: params.estimate.versions.map((row) => ({
      ...toWorkshopEstimateVersionSummaryDto(row),
      changed_since_send:
        params.changedSinceSend?.versionId === row.id
          ? {
              current_total_gross: params.changedSinceSend.current_total_gross,
            }
          : null,
    })),
    overrun_warning: toWorkshopEstimateOverrunDto(params.overrun),
    send_enabled: params.sendEnabled,
    intake_question_required: params.intakeQuestionRequired,
    remote_link_blocked: params.remoteLinkBlocked,
    overrun_threshold_pct: params.thresholdPct,
    live_total_gross: params.liveTotalGross,
    customer_send_blockers: params.customerSendBlockers,
    current_total_gross: params.deviation?.current_total_gross ?? null,
    deviation_pct: params.deviation?.deviation_pct ?? null,
    deviates: params.deviation?.deviates ?? false,
  };
}

export function toWorkshopEstimateDraftPreviewDto(
  lines: WorkshopEstimateLine[],
  totals: Totals,
): WorkshopEstimateDraftPreviewDto {
  return { lines, totals };
}

function taskChoicesOf(version: {
  snapshot: Prisma.JsonValue | null;
  declined_task_ids: string[];
}) {
  if (!version.snapshot) return [];
  const declined = new Set(version.declined_task_ids);
  return estimateTaskChoices(
    version.snapshot as unknown as WorkshopEstimateSnapshot,
  ).map(({ key, title, mandatory, task_id }) => ({
    key,
    title,
    mandatory,
    declined: declined.has(task_id),
  }));
}

export function toWorkshopEstimateVersionDetailDto(params: {
  version: WorkshopEstimateVersionSummaryRow & {
    status: WorkshopEstimateVersionSummaryRow['status'];
    snapshot: Prisma.JsonValue | null;
  };
  estimate: { id: string; estimate_number: string; workshop_order_id: string };
  draftPreview: WorkshopEstimateDraftPreviewDto | null;
}): WorkshopEstimateVersionDetailDto {
  return {
    ...toWorkshopEstimateVersionSummaryDto(params.version),
    estimate_id: params.estimate.id,
    estimate_number: params.estimate.estimate_number,
    workshop_order_id: params.estimate.workshop_order_id,
    tasks: taskChoicesOf(params.version),
    snapshot: params.version
      .snapshot as unknown as WorkshopEstimateSnapshotDto | null,
    draft_preview: params.draftPreview,
  };
}
