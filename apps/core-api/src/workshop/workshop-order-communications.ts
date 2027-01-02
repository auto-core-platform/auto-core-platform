import type {
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  EstimateNotificationChannel,
  EstimateSendChannel,
  NotificationOutboxStatus,
} from '@prisma/client';
import type {
  WorkshopCommunicationStatus,
  WorkshopOrderCommunicationDto,
} from './dto/workshop-order-communications.dto.js';

/** Entries one timeline returns, newest first. Each source is read with the same cap, so the merge is complete. */
export const WORKSHOP_COMMUNICATIONS_LIMIT = 100;

/** The customer's view of an estimate email. The internal states PENDING and SENDING read as one: QUEUED. */
const EMAIL_STATUS: Record<
  NotificationOutboxStatus,
  WorkshopCommunicationStatus
> = {
  PENDING: 'QUEUED',
  SENDING: 'QUEUED',
  ACCEPTED: 'SENT',
  FAILED: 'FAILED',
  SUPPRESSED: 'SUPPRESSED',
};

export interface EstimateEmailRecord {
  id: string;
  status: NotificationOutboxStatus;
  createdAt: Date;
  source_entity_id: string | null;
}

/** A confirmation mail of an approval, or the record that none was written (AUT-3882). */
export interface ConfirmationRecord {
  id: string;
  /** Null when no mail was written. */
  status: NotificationOutboxStatus | null;
  occurred_at: Date;
  version_id: string | null;
}

export interface ReadyEmailRecord {
  id: string;
  status: NotificationOutboxStatus;
  createdAt: Date;
}

/** A phone call that told the customer the car is ready (AUT-2028). */
export interface ReadyPhoneRecord {
  id: string;
  occurred_at: Date;
  actor_name: string | null;
}

/** An advisor decision after an appointment moved: phone call or "not needed" (AUT-2078). */
export interface ReschedulePhoneRecord {
  id: string;
  occurred_at: Date;
  actor_name: string | null;
  decision: 'PHONE' | 'NOT_NEEDED';
}

/** A call from the board that did or did not reach the customer (AUT-3756). */
export interface ContactAttemptRecord {
  id: string;
  occurred_at: Date;
  actor_name: string | null;
  outcome: 'REACHED' | 'NOT_REACHED';
}

export interface EstimateApprovalRecord {
  id: string;
  workshop_estimate_version_id: string;
  channel: EstimateApprovalChannel;
  decision: EstimateApprovalDecision;
  decided_at: Date;
  /** Name the customer typed on the device at the counter (AUT-1931). */
  typed_full_name?: string | null;
  without_send?: boolean;
  /** Set when staff withdrew the decision (AUT-3892). */
  revoked_at?: Date | null;
  revoked_by_name?: string | null;
  /** AUT-4239: the customer's withdrawal from a distance contract. */
  distance_contract?: ReadonlyArray<{ withdrawn_at: Date | null }>;
}

/**
 * An overrun record of this order (AUT-355). It yields a detection entry, and a notice entry once the customer was
 * told. The notice fields are those of the latest notice.
 */
export interface OverrunRecord {
  id: string;
  workshop_estimate_version_id: string;
  detected_at: Date;
  notified_at: Date | null;
  notified_channel: EstimateNotificationChannel | null;
}

/** A sent version of this order. One without an estimate email yields a handover entry (AUT-1922). */
export interface SentVersionRecord {
  id: string;
  version: number;
  sent_at: Date;
  /** How the send was made. Null for rows from before the channel was stored. */
  sent_channel: EstimateSendChannel | null;
  actor_name: string | null;
}

export interface WorkshopCommunicationsInput {
  /** Sent versions of this order. Empty when none was sent. */
  sentVersions?: SentVersionRecord[];
  emails: EstimateEmailRecord[];
  readyEmails: ReadyEmailRecord[];
  /** Appointment confirmation mails of this order (AUT-2079). Empty when none was sent. */
  appointmentEmails?: ReadyEmailRecord[];
  /** Phone ready notifications of this order. Empty when none was recorded. */
  readyPhones?: ReadyPhoneRecord[];
  /** Email notices about a moved appointment. */
  rescheduleEmails?: ReadyEmailRecord[];
  /** Phone and not-needed decisions about a moved appointment. */
  rescheduleDecisions?: ReschedulePhoneRecord[];
  approvals: EstimateApprovalRecord[];
  /** Calls recorded from the board. */
  contactAttempts?: ContactAttemptRecord[];
  /** Email notices about a new pickup time. */
  pickupDelayEmails?: ReadyEmailRecord[];
  /** Confirmation mails and skipped confirmations of this order's approvals. */
  confirmations?: ConfirmationRecord[];
  /** Overrun records of this order. Empty when the order has none. */
  overrunRecords?: OverrunRecord[];
  /** Version number by version id, for the versions of this order. */
  versionNumbers: ReadonlyMap<string, number>;
}

interface TimedEntry {
  id: string;
  at: Date;
  dto: WorkshopOrderCommunicationDto;
}

/** The withdrawal of a decision (AUT-3892); the decision keeps its own entry. */
function revocationEntries(
  row: EstimateApprovalRecord,
  versionNumbers: ReadonlyMap<string, number>,
): TimedEntry[] {
  if (!row.revoked_at) return [];
  const id = `${row.id}:revoked`;
  return [
    {
      id,
      at: row.revoked_at,
      dto: {
        id,
        kind: 'ESTIMATE_APPROVAL_REVOKED',
        channel: null,
        version: versionNumbers.get(row.workshop_estimate_version_id) ?? null,
        occurred_at: row.revoked_at.toISOString(),
        status: null,
        decision: row.decision,
        actor_name: row.revoked_by_name ?? null,
      },
    },
  ];
}

/** The customer withdrew from a distance contract (AUT-4239). */
function withdrawalEntries(
  row: EstimateApprovalRecord,
  versionNumbers: ReadonlyMap<string, number>,
): TimedEntry[] {
  return (row.distance_contract ?? []).flatMap(({ withdrawn_at }) => {
    if (!withdrawn_at) return [];
    const id = `${row.id}:withdrawn`;
    return [
      {
        id,
        at: withdrawn_at,
        dto: {
          id,
          kind: 'ESTIMATE_WITHDRAWN' as const,
          channel: 'LINK' as const,
          version: versionNumbers.get(row.workshop_estimate_version_id) ?? null,
          occurred_at: withdrawn_at.toISOString(),
          status: null,
          decision: null,
          actor_name: null,
        },
      },
    ];
  });
}

/** The entries of one overrun record: when it was found, and when the customer was told (if they were). */
function overrunEntries(
  row: OverrunRecord,
  versionNumbers: ReadonlyMap<string, number>,
): TimedEntry[] {
  const version = versionNumbers.get(row.workshop_estimate_version_id) ?? null;
  const detection: TimedEntry = {
    id: row.id,
    at: row.detected_at,
    dto: {
      id: row.id,
      kind: 'OVERRUN_DETECTED',
      channel: null,
      version,
      occurred_at: row.detected_at.toISOString(),
      status: null,
      decision: null,
      actor_name: null,
    },
  };
  if (row.notified_at === null || row.notified_channel === null) {
    return [detection];
  }
  return [
    detection,
    {
      id: row.id,
      at: row.notified_at,
      dto: {
        id: row.id,
        kind: 'OVERRUN_NOTIFICATION',
        channel: row.notified_channel,
        version,
        occurred_at: row.notified_at.toISOString(),
        status: null,
        decision: null,
        actor_name: null,
      },
    },
  ];
}

function confirmationEntry(
  row: ConfirmationRecord,
  versionNumbers: ReadonlyMap<string, number>,
): TimedEntry {
  return {
    id: row.id,
    at: row.occurred_at,
    dto: {
      id: row.id,
      kind:
        row.status === null
          ? 'ESTIMATE_CONFIRMATION_SKIPPED'
          : 'ESTIMATE_CONFIRMATION_EMAIL',
      channel: row.status === null ? null : 'EMAIL',
      version:
        row.version_id === null
          ? null
          : (versionNumbers.get(row.version_id) ?? null),
      occurred_at: row.occurred_at.toISOString(),
      status: row.status === null ? null : EMAIL_STATUS[row.status],
      decision: null,
      actor_name: null,
    },
  };
}

/**
 * The customer side of one order as a single list (runbook §2d): the estimate emails, the decisions taken on them and
 * the overrun entries, newest first. Each entry is built from the fields listed here only, so no address, body,
 * subject or typed name leaves the server through this list.
 */
export function buildWorkshopOrderCommunications({
  sentVersions = [],
  emails,
  readyEmails,
  appointmentEmails = [],
  readyPhones = [],
  rescheduleEmails = [],
  rescheduleDecisions = [],
  approvals,
  contactAttempts = [],
  pickupDelayEmails = [],
  confirmations = [],
  overrunRecords = [],
  versionNumbers,
}: WorkshopCommunicationsInput): WorkshopOrderCommunicationDto[] {
  const emailedVersionIds = new Set(emails.map((row) => row.source_entity_id));
  const entries: TimedEntry[] = [
    ...sentVersions
      .filter((row) =>
        row.sent_channel === null
          ? !emailedVersionIds.has(row.id)
          : row.sent_channel === 'IN_PERSON',
      )
      .map((row): TimedEntry => ({
        id: row.id,
        at: row.sent_at,
        dto: {
          id: row.id,
          kind: 'ESTIMATE_HANDOVER',
          channel: null,
          version: row.version,
          occurred_at: row.sent_at.toISOString(),
          status: null,
          decision: null,
          actor_name: row.actor_name,
        },
      })),
    ...readyPhones.map((row): TimedEntry => ({
      id: row.id,
      at: row.occurred_at,
      dto: {
        id: row.id,
        kind: 'READY_PHONE',
        channel: 'PHONE',
        version: null,
        occurred_at: row.occurred_at.toISOString(),
        status: null,
        decision: null,
        actor_name: row.actor_name,
      },
    })),
    ...contactAttempts.map((row): TimedEntry => ({
      id: row.id,
      at: row.occurred_at,
      dto: {
        id: row.id,
        kind:
          row.outcome === 'REACHED'
            ? 'CUSTOMER_REACHED'
            : 'CUSTOMER_NOT_REACHED',
        channel: 'PHONE',
        version: null,
        occurred_at: row.occurred_at.toISOString(),
        status: null,
        decision: null,
        actor_name: row.actor_name,
      },
    })),
    ...pickupDelayEmails.map((row): TimedEntry => ({
      id: row.id,
      at: row.createdAt,
      dto: {
        id: row.id,
        kind: 'PICKUP_DELAY_EMAIL',
        channel: 'EMAIL',
        version: null,
        occurred_at: row.createdAt.toISOString(),
        status: EMAIL_STATUS[row.status],
        decision: null,
        actor_name: null,
      },
    })),
    ...rescheduleDecisions.map((row): TimedEntry => ({
      id: row.id,
      at: row.occurred_at,
      dto: {
        id: row.id,
        kind:
          row.decision === 'PHONE'
            ? 'RESCHEDULE_PHONE'
            : 'RESCHEDULE_NOT_NEEDED',
        channel: row.decision === 'PHONE' ? 'PHONE' : null,
        version: null,
        occurred_at: row.occurred_at.toISOString(),
        status: null,
        decision: null,
        actor_name: row.actor_name,
      },
    })),
    ...rescheduleEmails.map((row): TimedEntry => ({
      id: row.id,
      at: row.createdAt,
      dto: {
        id: row.id,
        kind: 'RESCHEDULE_EMAIL',
        channel: 'EMAIL',
        version: null,
        occurred_at: row.createdAt.toISOString(),
        status: EMAIL_STATUS[row.status],
        decision: null,
        actor_name: null,
      },
    })),
    ...readyEmails.map((row): TimedEntry => ({
      id: row.id,
      at: row.createdAt,
      dto: {
        id: row.id,
        kind: 'READY_EMAIL',
        channel: 'EMAIL',
        version: null,
        occurred_at: row.createdAt.toISOString(),
        status: EMAIL_STATUS[row.status],
        decision: null,
        actor_name: null,
      },
    })),
    ...appointmentEmails.map((row): TimedEntry => ({
      id: row.id,
      at: row.createdAt,
      dto: {
        id: row.id,
        kind: 'APPOINTMENT_CONFIRMATION_EMAIL',
        channel: 'EMAIL',
        version: null,
        occurred_at: row.createdAt.toISOString(),
        status: EMAIL_STATUS[row.status],
        decision: null,
        actor_name: null,
      },
    })),
    ...emails.map((row): TimedEntry => ({
      id: row.id,
      at: row.createdAt,
      dto: {
        id: row.id,
        kind: 'ESTIMATE_EMAIL',
        channel: 'EMAIL',
        version:
          row.source_entity_id === null
            ? null
            : (versionNumbers.get(row.source_entity_id) ?? null),
        occurred_at: row.createdAt.toISOString(),
        status: EMAIL_STATUS[row.status],
        decision: null,
        actor_name: null,
      },
    })),
    ...overrunRecords.flatMap((row) => overrunEntries(row, versionNumbers)),
    ...approvals.flatMap((row) => revocationEntries(row, versionNumbers)),
    ...approvals.flatMap((row) => withdrawalEntries(row, versionNumbers)),
    ...confirmations.map((row) => confirmationEntry(row, versionNumbers)),
    ...approvals.map((row): TimedEntry => ({
      id: row.id,
      at: row.decided_at,
      dto: {
        id: row.id,
        kind: 'ESTIMATE_APPROVAL',
        channel: row.channel,
        version: versionNumbers.get(row.workshop_estimate_version_id) ?? null,
        occurred_at: row.decided_at.toISOString(),
        status: null,
        decision: row.decision,
        actor_name: null,
        ...((row.channel === 'IN_PERSON' || row.without_send) &&
        row.typed_full_name
          ? { customer_name: row.typed_full_name }
          : {}),
        ...(row.without_send ? { without_send: true } : {}),
      },
    })),
  ];

  // Ties on the time fall back to the id, so two reads of the same rows return the same order.
  entries.sort(
    (a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id),
  );
  return entries
    .slice(0, WORKSHOP_COMMUNICATIONS_LIMIT)
    .map((entry) => entry.dto);
}

export type CustomerWaitingTriageSource =
  'WORKSHOP_TASK_WAITING_CUSTOMER' | 'ESTIMATE_AWAITING_CUSTOMER_RESPONSE';

export interface CustomerWaitingTriageRecord {
  entity_id: string;
  site_id: string;
  workshop_order_id: string;
  source: CustomerWaitingTriageSource;
  created_at: Date;
  due_at: Date | null;
}

export function customerWaitingTriageReason(
  source: CustomerWaitingTriageSource,
): string {
  return source;
}

export function customerWaitingTriageRecordLink(
  workshopOrderId: string,
): string {
  return `/workshop/orders/${workshopOrderId}`;
}

/** Inverse of `customerWaitingTriageRecordLink`; null for other links. */
export function workshopOrderIdFromRecordLink(link: string): string | null {
  return /^\/workshop\/orders\/([^/?]+)$/.exec(link)?.[1] ?? null;
}

/**
 * Maps preloaded customer-waiting rows into deterministic triage candidates.
 * No I/O — callers batch-load tasks and sent estimate versions first.
 */
export function buildCustomerWaitingTriageCandidates(
  records: CustomerWaitingTriageRecord[],
): Array<{
  kind: 'CUSTOMER_WAITING';
  entity_id: string;
  site_id: string;
  reason: string;
  created_at: Date;
  due_at: Date | null;
  record_link: string;
  allowed_action: 'OPEN_RECORD';
}> {
  return records.map((row) => ({
    kind: 'CUSTOMER_WAITING' as const,
    entity_id: row.entity_id,
    site_id: row.site_id,
    reason: customerWaitingTriageReason(row.source),
    created_at: row.created_at,
    due_at: row.due_at,
    record_link: customerWaitingTriageRecordLink(row.workshop_order_id),
    allowed_action: 'OPEN_RECORD' as const,
  }));
}
