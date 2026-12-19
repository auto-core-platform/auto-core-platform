import type { SignatureRequest } from '@prisma/client';
import type {
  AcknowledgementOutcome,
  SignatureFolderObservation,
} from './signature-provider.port.js';

export type ObservationAction =
  | 'SIGN'
  | 'PARTIAL'
  | 'EXPIRE'
  /** A signature on a CANCELLED or FAILED request: evidence is stored, no domain effect. */
  | 'LATE'
  | 'INTEGRITY'
  /** Stale snapshot or nothing to change: monotonic rules make it a no-op. */
  | 'NOOP';

export type ObservationPlan = {
  action: ObservationAction;
  ack: AcknowledgementOutcome;
  /** Stable ACP text, never provider text or PII. */
  ackMessage?: string;
  /** The folder version ACP pins (a request found in PREPARING adopts the observed one). */
  versionId: string | null;
};

type Plannable = Pick<SignatureRequest, 'status' | 'external_version_id'>;

function observedVersionId(
  observation: SignatureFolderObservation,
): string | null {
  return observation.version?.id ?? observation.versions[0]?.id ?? null;
}

/** A folder whose current version is not the one ACP pinned was changed outside ACP. */
function versionChanged(
  request: Plannable,
  observation: SignatureFolderObservation,
): boolean {
  const pinned = request.external_version_id;
  return Boolean(
    pinned && observation.version && observation.version.id !== pinned,
  );
}

/** Terminal requests only ever see a late signature or a no-op (monotonic rules, ADR-0049 §5.2). */
function terminalAction(
  request: Plannable,
  observation: SignatureFolderObservation,
): ObservationAction {
  const superseded =
    request.status === 'CANCELLED' || request.status === 'FAILED';
  return superseded && observation.status === 'SIGNED' ? 'LATE' : 'NOOP';
}

function openAction(
  request: Plannable,
  observation: SignatureFolderObservation,
): ObservationAction {
  switch (observation.status) {
    case 'SIGNED':
      return 'SIGN';
    case 'EXPIRED':
      return 'EXPIRE';
    case 'PARTIALLY_SIGNED':
      return request.status === 'PARTIALLY_SIGNED' ? 'NOOP' : 'PARTIAL';
    case 'PENDING':
      return 'NOOP';
  }
}

/**
 * Maps one observation of a non-pending folder to what ACP does (ADR-0049 §4). Pure: the caller handles
 * `Pending` (never acknowledged) and unknown folders before it gets here.
 */
export function planObservation(
  request: Plannable,
  observation: SignatureFolderObservation,
): ObservationPlan {
  const preparing = request.status === 'PREPARING';
  const versionId = preparing
    ? observedVersionId(observation)
    : (request.external_version_id ?? observedVersionId(observation));
  if (!preparing && versionChanged(request, observation)) {
    return {
      action: 'INTEGRITY',
      ack: 'ERROR',
      ackMessage: 'ACP_VERSION_CHANGED_OUTSIDE',
      versionId,
    };
  }
  const action = ['SIGNED', 'EXPIRED', 'CANCELLED', 'FAILED'].includes(
    request.status,
  )
    ? terminalAction(request, observation)
    : openAction(request, observation);
  return {
    action,
    ack: 'SUCCESS',
    ackMessage: action === 'LATE' ? 'superseded in ACP' : undefined,
    versionId,
  };
}
