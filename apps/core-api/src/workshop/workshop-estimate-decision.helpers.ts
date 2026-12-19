import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  type EstimateCustomerReaction,
  Prisma,
  WorkshopEstimateStatus,
} from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import type { AppendedDomainEvent } from '../domain-event-store/domain-event-store.service.js';
import type { DomainEventTxClient } from '../domain-event-store/domain-event.rows.js';
import { appendWorkshopEstimateDecidedDomainEvent } from './workshop-domain-event.helpers.js';

/** Channels an advisor may record. LINK is the customer's own link, and ADVISOR_RECORDED is legacy. */
export const ADVISOR_DECISION_CHANNELS = [
  EstimateApprovalChannel.PHONE,
  EstimateApprovalChannel.IN_PERSON,
  EstimateApprovalChannel.EMAIL,
] as const;
export type AdvisorDecisionChannel = (typeof ADVISOR_DECISION_CHANNELS)[number];

/** Recipient key of the internal in-app event (no personal data in the unique key, ADR-0025 §6). */
export const ESTIMATE_DECISION_RECIPIENT_KEY = 'advisors';

type DecisionConflict = { code: string; message: string };

const EXPIRED_CONFLICT: DecisionConflict = {
  code: 'ESTIMATE_VERSION_EXPIRED',
  message: 'The validity of this estimate version has passed.',
};

const DECISION_CONFLICTS: Partial<
  Record<WorkshopEstimateStatus, DecisionConflict>
> = {
  DRAFT: {
    code: 'ESTIMATE_VERSION_NOT_SENT',
    message: 'Only a sent estimate version can be decided.',
  },
  SUPERSEDED: {
    code: 'ESTIMATE_VERSION_SUPERSEDED',
    message:
      'A newer version of this estimate was sent. The decision belongs to the current version.',
  },
  EXPIRED: EXPIRED_CONFLICT,
  APPROVED: {
    code: 'ESTIMATE_VERSION_ALREADY_DECIDED',
    message: 'This estimate version already has a decision.',
  },
  DECLINED: {
    code: 'ESTIMATE_VERSION_ALREADY_DECIDED',
    message: 'This estimate version already has a decision.',
  },
};

function isPastValidity(
  version: { valid_until: Date | null },
  now: Date,
): boolean {
  return (
    version.valid_until !== null &&
    version.valid_until.getTime() <= now.getTime()
  );
}

function decisionConflict(
  version: { status: WorkshopEstimateStatus; valid_until: Date | null },
  now: Date,
): DecisionConflict | null {
  if (version.status !== WorkshopEstimateStatus.SENT) {
    return DECISION_CONFLICTS[version.status] ?? null;
  }
  return isPastValidity(version, now) ? EXPIRED_CONFLICT : null;
}

/** 409 for a version that cannot take a decision (ADR-0025 §4). Outdated and superseded versions are refused. */
export function assertVersionDecidable(
  version: { status: WorkshopEstimateStatus; valid_until: Date | null },
  now: Date,
): void {
  const conflict = decisionConflict(version, now);
  if (conflict) {
    throw new ConflictException({
      code: conflict.code,
      message: conflict.message,
    });
  }
}

/** The advisor must confirm the amount the customer was quoted: it has to equal the sent gross total. */
export function assertAmountQuoted(
  quoted: string,
  total: Prisma.Decimal | null,
): void {
  if (total === null) {
    throw new ConflictException({
      code: 'ESTIMATE_VERSION_NOT_DECIDABLE',
      message: 'The estimate version has no total to confirm the amount with.',
    });
  }
  if (!new Prisma.Decimal(quoted).equals(total)) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_AMOUNT_MISMATCH',
      message: `The amount quoted (${quoted}) does not match the estimate total (${total.toFixed(2)}).`,
      expected_amount_gross: total.toFixed(2),
    });
  }
}

/** The customer's decision time: now by default, or a time from the call, between sending and now. */
export function resolveAdvisorDecidedAt(
  value: string | null | undefined,
  sentAt: Date | null,
  now: Date,
): Date {
  if (value === undefined || value === null) {
    return now;
  }
  const decidedAt = new Date(value);
  const invalid =
    Number.isNaN(decidedAt.getTime()) ||
    decidedAt.getTime() > now.getTime() ||
    (sentAt !== null && decidedAt.getTime() < sentAt.getTime());
  if (invalid) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_DECISION_TIME_INVALID',
      message:
        'The decision time must be after the estimate was sent and must not lie in the future.',
    });
  }
  return decidedAt;
}

/**
 * The customer reaction recorded with a decision must fit it (AUT-355). An approval never comes with a refusal, and a
 * refusal never comes with an agreement. No reaction is always allowed.
 */
const REACTIONS_FOR_DECISION: Record<
  EstimateApprovalDecision,
  readonly EstimateCustomerReaction[]
> = {
  [EstimateApprovalDecision.APPROVED]: ['AGREED', 'QUESTIONED'],
  [EstimateApprovalDecision.DECLINED]: [
    'DECLINED',
    'QUESTIONED',
    'CALLBACK_REQUESTED',
  ],
};

/**
 * The reaction is optional. One that is given has to fit the decision, so a record never says "refused" and "agreed"
 * at once. A null from a client counts as no reaction, the same as an absent one.
 */
export function assertReactionFits(
  decision: EstimateApprovalDecision,
  reaction: EstimateCustomerReaction | null | undefined,
): void {
  if (
    reaction === undefined ||
    reaction === null ||
    REACTIONS_FOR_DECISION[decision].includes(reaction)
  ) {
    return;
  }
  throw new UnprocessableEntityException({
    code: 'ESTIMATE_REACTION_MISMATCH',
    message:
      'The customer reaction does not fit the decision that was recorded.',
  });
}

export type AdvisorDecisionProof = {
  note: string | null;
  customerName: string | null;
};

/**
 * The proof of an advisor-recorded decision (AUT-1931). A customer who typed their name and confirmed on the device
 * at the counter is the proof, so the note is optional then. Without it the note stays required. The device
 * confirmation only exists for the in-person channel.
 */
export function resolveAdvisorProof(input: {
  channel: AdvisorDecisionChannel;
  note: string | undefined;
  customerName: string | undefined;
  customerConfirmed: boolean | undefined;
}): AdvisorDecisionProof {
  const hasName = !!input.customerName;
  const confirmed = input.customerConfirmed === true;
  if (hasName !== confirmed) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_PROOF_INCOMPLETE',
      message:
        'The customer name and the confirmation on the device belong together.',
    });
  }
  if (hasName && input.channel !== 'IN_PERSON') {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_CUSTOMER_PROOF_CHANNEL',
      message: 'A confirmation on the device is only possible in person.',
    });
  }
  if (!hasName && !input.note) {
    throw new UnprocessableEntityException({
      code: 'ESTIMATE_NOTE_REQUIRED',
      message:
        'A note is required when the customer did not confirm on the device.',
    });
  }
  return { note: input.note ?? null, customerName: input.customerName ?? null };
}

/** Version status a decision moves to. Only SENT versions are moved, and only by a guarded update. */
export function decisionToVersionStatus(
  decision: EstimateApprovalDecision,
): WorkshopEstimateStatus {
  return decision === EstimateApprovalDecision.APPROVED
    ? WorkshopEstimateStatus.APPROVED
    : WorkshopEstimateStatus.DECLINED;
}

/** A decision needs the frozen snapshot hash and legal text of the send; shared by every decision writer. */
export function assertSentSnapshot(version: {
  snapshot_sha256: string | null;
  legal_text_version: string | null;
  legal_text_sha256: string | null;
}): asserts version is {
  snapshot_sha256: string;
  legal_text_version: string;
  legal_text_sha256: string;
} {
  if (
    !version.snapshot_sha256 ||
    !version.legal_text_version ||
    !version.legal_text_sha256
  ) {
    throw new ConflictException({
      code: 'ESTIMATE_VERSION_NOT_DECIDABLE',
      message:
        'The estimate version has no sent snapshot to record a decision against.',
    });
  }
}

/**
 * Whether a signature made at `signedAt` can still approve the version (ADR-0049 §5.3): a `SENT` version, or one
 * the lazy expiry flipped to `EXPIRED`, as long as the signature is not after `valid_until`. `DECIDED` means
 * another channel was faster; everything else (superseded, draft, late) is a late signature.
 */
export function signatureDecisionBlock(
  version: { status: WorkshopEstimateStatus; valid_until: Date | null },
  signedAt: Date,
): 'OPEN' | 'DECIDED' | 'LATE' {
  if (
    version.status === WorkshopEstimateStatus.APPROVED ||
    version.status === WorkshopEstimateStatus.DECLINED
  ) {
    return 'DECIDED';
  }
  const open =
    version.status === WorkshopEstimateStatus.SENT ||
    version.status === WorkshopEstimateStatus.EXPIRED;
  const inTime =
    version.valid_until === null ||
    signedAt.getTime() <= version.valid_until.getTime();
  return open && inTime ? 'OPEN' : 'LATE';
}

export type AdvisorDecisionEvidenceInput = {
  tenantId: string;
  versionId: string;
  version: {
    snapshot_sha256: string | null;
    pdf_sha256: string | null;
    legal_text_version: string | null;
    legal_text_sha256: string | null;
  };
  decision: EstimateApprovalDecision;
  channel: AdvisorDecisionChannel;
  decidedAt: Date;
  amountGross: string;
  reaction: EstimateCustomerReaction | undefined;
  note: string | null;
  customerName: string | null;
  recordedByUserId: string;
};

/**
 * Evidence row for an advisor-recorded decision. The hashes and the legal text come from the sent version, so the
 * row refers to exactly what the customer was shown. No IP address or user agent is stored for an advisor-recorded
 * decision (AUT-355). The name the customer typed on the device at the counter is stored (AUT-1931).
 */
export function buildAdvisorApprovalData(
  input: AdvisorDecisionEvidenceInput,
): Prisma.WorkshopEstimateApprovalUncheckedCreateInput {
  const { version } = input;
  assertSentSnapshot(version);
  return {
    tenant_id: input.tenantId,
    workshop_estimate_version_id: input.versionId,
    channel: input.channel,
    decision: input.decision,
    decided_at: input.decidedAt,
    content_sha256: version.snapshot_sha256,
    pdf_sha256: version.pdf_sha256,
    legal_text_version: version.legal_text_version,
    legal_text_sha256: version.legal_text_sha256,
    legal_blocks_accepted: false,
    b2c_declaration_accepted: false,
    amount_quoted_gross: new Prisma.Decimal(input.amountGross),
    customer_reaction: input.reaction ?? null,
    note: input.note,
    typed_full_name: input.customerName,
    recorded_by_user_id: input.recordedByUserId,
  };
}

/**
 * Commits the estimate-decided domain event in the caller's transaction (AUT-536). The internal
 * in-app notice is written asynchronously by the bounded consumer (AUT-544).
 */
export async function appendEstimateDecisionDomainEvent(
  tx: DomainEventTxClient,
  input: {
    tenantId: string;
    siteId: string;
    approvalId: string;
    versionId: string;
    workshopOrderId: string;
    decision: EstimateApprovalDecision;
    decidedAt: Date;
    traceId: string;
    domainEventStore: DomainEventStoreService;
  },
): Promise<AppendedDomainEvent | null> {
  return appendWorkshopEstimateDecidedDomainEvent(tx, input.domainEventStore, {
    tenantId: input.tenantId,
    siteId: input.siteId,
    workshopOrderId: input.workshopOrderId,
    approvalId: input.approvalId,
    versionId: input.versionId,
    decision: input.decision,
    occurredAt: input.decidedAt,
    traceId: input.traceId,
  });
}
