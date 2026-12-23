import { useCallback } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import type { AgentProposal } from '@/api/agent-proposals'

/** Stable reason codes of the API (AUT-2323); each has DE/EN copy under `approvals.reasons`. */
type ReasonCode =
  | 'AGENT_PROPOSAL_ORDER_INVOICED'
  | 'AGENT_PROPOSAL_ORDER_CANCELLED'
  | 'AGENT_PROPOSAL_ORDER_LOCKED'
  | 'AGENT_PROPOSAL_TARGET_CHANGED'
  | 'AGENT_PROPOSAL_ALREADY_RESUBMITTED'
  | 'CUSTOMER_NO_CHANGES'

/** Fallback for answers without a code (single approval answers with the English message only). */
const MESSAGE_CODES: ReadonlyArray<readonly [RegExp, ReasonCode]> = [
  [/Workshop order is already invoiced/i, 'AGENT_PROPOSAL_ORDER_INVOICED'],
  [/Workshop order is cancelled/i, 'AGENT_PROPOSAL_ORDER_CANCELLED'],
  [/stock-prep orders cannot be edited/i, 'AGENT_PROPOSAL_ORDER_LOCKED'],
  [/Order changed since the proposal was made/i, 'AGENT_PROPOSAL_TARGET_CHANGED'],
]

const REASON_TEXT: Record<ReasonCode, (t: TFunction<'agent'>) => string> = {
  AGENT_PROPOSAL_ORDER_INVOICED: (t) => t('approvals.reasons.AGENT_PROPOSAL_ORDER_INVOICED'),
  AGENT_PROPOSAL_ORDER_CANCELLED: (t) => t('approvals.reasons.AGENT_PROPOSAL_ORDER_CANCELLED'),
  AGENT_PROPOSAL_ORDER_LOCKED: (t) => t('approvals.reasons.AGENT_PROPOSAL_ORDER_LOCKED'),
  AGENT_PROPOSAL_TARGET_CHANGED: (t) => t('approvals.reasons.AGENT_PROPOSAL_TARGET_CHANGED'),
  AGENT_PROPOSAL_ALREADY_RESUBMITTED: (t) => t('approvals.reasons.AGENT_PROPOSAL_ALREADY_RESUBMITTED'),
  CUSTOMER_NO_CHANGES: (t) => t('approvals.reasons.CUSTOMER_NO_CHANGES'),
}

const isReasonCode = (code: string | null | undefined): code is ReasonCode =>
  !!code && Object.hasOwn(REASON_TEXT, code)

/** The localized copy of a known code or server message; null when it is unknown. */
export type ReasonLocalizer = (code: string | null | undefined, message?: string) => string | null

export function useReasonLocalizer(): ReasonLocalizer {
  const { t } = useTranslation('agent')
  return useCallback(
    (code, message) => {
      const resolved = isReasonCode(code)
        ? code
        : (MESSAGE_CODES.find(([pattern]) => !!message && pattern.test(message))?.[1] ?? null)
      return resolved ? REASON_TEXT[resolved](t) : null
    },
    [t],
  )
}

/** A failed proposal, or a pending one with a stored conflict, keeps its reason after a reload. */
export const isReasonBearingStatus = (proposal: AgentProposal): boolean =>
  proposal.status === 'FAILED' || proposal.status === 'PENDING'

/** The order can no longer take lines: the proposal can only be rejected. */
export const isLockedOrderProposal = (proposal: AgentProposal): boolean =>
  proposal.workshop_order_summary?.is_locked === true
