import type { TFunction } from 'i18next'

import { fetchAgentProposalsList, type AgentProposal } from '@/api/agent-proposals'
import { formatDate } from '@/lib/format'
import { isManuallyCompleted } from './proposal-manual'
import type { ReasonLocalizer } from './proposal-reason'

const MAX_REASON_LENGTH = 80

const shorten = (text: string): string =>
  text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text

const withReason = (t: TFunction<'agent'>, head: string, reason: string | null): string =>
  reason?.trim() ? `${head}${t('approvals.settled.reasonSuffix', { reason: shorten(reason.trim()) })}` : head

/** What happened to a proposal that is no longer pending; null while it can still be decided. */
export function describeSettledProposal(
  proposal: AgentProposal,
  t: TFunction<'agent'>,
  localize: ReasonLocalizer,
): string | null {
  const name = proposal.decided_by_name?.trim()
  switch (proposal.status) {
    case 'REJECTED':
      return withReason(
        t,
        name ? t('approvals.settled.rejectedBy', { name }) : t('approvals.settled.rejected'),
        proposal.reason,
      )
    case 'APPROVED':
    case 'EXECUTED':
      if (isManuallyCompleted(proposal)) {
        return name
          ? t('approvals.settled.completedBy', { name })
          : t('approvals.settled.completed')
      }
      return name
        ? t('approvals.settled.approvedBy', { name })
        : t('approvals.settled.approved')
    case 'EXPIRED':
      return t('approvals.settled.expired', { date: formatDate(proposal.expires_at) })
    case 'FAILED':
      return (
        localize(proposal.reason_code, proposal.reason ?? undefined) ??
        t('approvals.settled.failed')
      )
    default:
      return null
  }
}

/** Reloads one proposal after a refused decision; null when it is still pending or cannot be loaded. */
export async function loadSettledProposalMessage(
  id: string,
  t: TFunction<'agent'>,
  localize: ReasonLocalizer,
): Promise<string | null> {
  try {
    const { data } = await fetchAgentProposalsList({ ids: [id], limit: 1 })
    const proposal = data.find((entry) => entry.id === id)
    return proposal ? describeSettledProposal(proposal, t, localize) : null
  } catch {
    return null
  }
}
