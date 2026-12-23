import { CUSTOMER_EMAIL_TAKEN_MESSAGE } from '../customer/customer-email-taken.js';
import {
  CUSTOMER_DUPLICATE_CODE,
  CUSTOMER_STALE_PROPOSAL_CODE,
} from '../customer/customer-propose.constants.js';
import {
  ORDER_CANCELLED_MESSAGE,
  ORDER_INVOICED_MESSAGE,
  STOCK_PREP_LOCKED_MESSAGE,
} from '../workshop/workshop-order.helpers.js';
import { STALE_PROPOSAL_TARGET_MESSAGE } from '../pending-action-executor/pending-action-executor.util.js';
import { VEHICLE_DUPLICATE_CODE } from '../vehicle/vehicle-propose.constants.js';
import { AGENT_PROPOSAL_SUBMIT_ERROR_CODES } from './agent-proposal-submit-validation.js';

/** Stable codes for why a proposal could not be executed (AUT-2323). */
export const AGENT_PROPOSAL_REASON_CODES = {
  ORDER_INVOICED: 'AGENT_PROPOSAL_ORDER_INVOICED',
  ORDER_CANCELLED: 'AGENT_PROPOSAL_ORDER_CANCELLED',
  ORDER_LOCKED: 'AGENT_PROPOSAL_ORDER_LOCKED',
  TARGET_CHANGED: 'AGENT_PROPOSAL_TARGET_CHANGED',
  CUSTOMER_CHANGED: 'AGENT_PROPOSAL_CUSTOMER_CHANGED',
  DATA_CHANGED: 'AGENT_PROPOSAL_DATA_CHANGED',
  EMAIL_TAKEN: 'AGENT_PROPOSAL_EMAIL_TAKEN',
  VEHICLE_EXISTS: 'AGENT_PROPOSAL_VEHICLE_EXISTS',
  ACTION_UNAVAILABLE: 'AGENT_PROPOSAL_ACTION_UNAVAILABLE',
  PAYLOAD_INVALID: AGENT_PROPOSAL_SUBMIT_ERROR_CODES.PAYLOAD_INVALID,
} as const;

const REASON_MESSAGES: ReadonlyArray<readonly [string, string]> = [
  [ORDER_INVOICED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_INVOICED],
  [ORDER_CANCELLED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_CANCELLED],
  [STOCK_PREP_LOCKED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_LOCKED],
  [STALE_PROPOSAL_TARGET_MESSAGE, AGENT_PROPOSAL_REASON_CODES.TARGET_CHANGED],
];

/** Texts with variable parts (ids, field lists); checked after the exact messages above. */
const REASON_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    new RegExp(`^${CUSTOMER_STALE_PROPOSAL_CODE}:`),
    AGENT_PROPOSAL_REASON_CODES.CUSTOMER_CHANGED,
  ],
  [
    new RegExp(
      `^${CUSTOMER_DUPLICATE_CODE}:|${CUSTOMER_EMAIL_TAKEN_MESSAGE}|Unique constraint failed on the fields:.*email`,
    ),
    AGENT_PROPOSAL_REASON_CODES.EMAIL_TAKEN,
  ],
  [
    new RegExp(`^${VEHICLE_DUPLICATE_CODE}:`),
    AGENT_PROPOSAL_REASON_CODES.VEHICLE_EXISTS,
  ],
  [
    /changed since (this proposal was created|the suggestion was made)/,
    AGENT_PROPOSAL_REASON_CODES.DATA_CHANGED,
  ],
  [
    /^(Unsupported action|Missing executor factory)/,
    AGENT_PROPOSAL_REASON_CODES.ACTION_UNAVAILABLE,
  ],
  [
    /^The action payload is invalid$|^Invalid .*payload$|payload (site )?(requires|must)/,
    AGENT_PROPOSAL_REASON_CODES.PAYLOAD_INVALID,
  ],
];

/** Maps the stored (English) execution failure text to its stable code; null for unknown texts. */
export function agentProposalReasonCode(
  reason: string | null | undefined,
): string | null {
  if (!reason) return null;
  return (
    REASON_MESSAGES.find(([message]) => message === reason)?.[1] ??
    REASON_PATTERNS.find(([pattern]) => pattern.test(reason))?.[1] ??
    null
  );
}
