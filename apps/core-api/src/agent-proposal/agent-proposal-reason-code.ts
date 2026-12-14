import {
  ORDER_CANCELLED_MESSAGE,
  ORDER_INVOICED_MESSAGE,
  STOCK_PREP_LOCKED_MESSAGE,
} from '../workshop/workshop-order.helpers.js';
import { STALE_PROPOSAL_TARGET_MESSAGE } from '../pending-action-executor/pending-action-executor.util.js';

/** Stable codes for why a proposal could not be executed (AUT-2323). */
export const AGENT_PROPOSAL_REASON_CODES = {
  ORDER_INVOICED: 'AGENT_PROPOSAL_ORDER_INVOICED',
  ORDER_CANCELLED: 'AGENT_PROPOSAL_ORDER_CANCELLED',
  ORDER_LOCKED: 'AGENT_PROPOSAL_ORDER_LOCKED',
  TARGET_CHANGED: 'AGENT_PROPOSAL_TARGET_CHANGED',
} as const;

const REASON_MESSAGES: ReadonlyArray<readonly [string, string]> = [
  [ORDER_INVOICED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_INVOICED],
  [ORDER_CANCELLED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_CANCELLED],
  [STOCK_PREP_LOCKED_MESSAGE, AGENT_PROPOSAL_REASON_CODES.ORDER_LOCKED],
  [STALE_PROPOSAL_TARGET_MESSAGE, AGENT_PROPOSAL_REASON_CODES.TARGET_CHANGED],
];

/** Maps the stored (English) execution failure text to its stable code; null for unknown texts. */
export function agentProposalReasonCode(
  reason: string | null | undefined,
): string | null {
  if (!reason) return null;
  return REASON_MESSAGES.find(([message]) => message === reason)?.[1] ?? null;
}
