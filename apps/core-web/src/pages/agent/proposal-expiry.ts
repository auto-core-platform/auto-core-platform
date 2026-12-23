import type { AgentProposal } from '@/api/agent-proposals'

const SOON_MS = 24 * 60 * 60 * 1000

/** An open proposal with less than 24 hours left (AUT-2799). */
export function isExpiringSoon(proposal: AgentProposal, now: number = Date.now()): boolean {
  if (proposal.status !== 'PENDING') return false
  const left = Date.parse(proposal.expires_at) - now
  return left > 0 && left < SOON_MS
}

/** Within the 24 hours: does the proposal still lapse today (local calendar day)? */
export function expiresToday(proposal: AgentProposal, now: Date = new Date()): boolean {
  return new Date(proposal.expires_at).toDateString() === now.toDateString()
}

/** Expiring proposals move to the top, the soonest first; all other rows keep their order. */
export function expiringSoonFirst<T extends object>(rows: T[], now: number = Date.now()): T[] {
  const proposalOf = (row: T) => (row as { proposal?: AgentProposal }).proposal
  const isSoon = (row: T) => {
    const proposal = proposalOf(row)
    return proposal !== undefined && isExpiringSoon(proposal, now)
  }
  const lapsesAt = (row: T) => Date.parse(proposalOf(row)?.expires_at ?? '')
  return [
    ...rows.filter(isSoon).sort((a, b) => lapsesAt(a) - lapsesAt(b)),
    ...rows.filter((row) => !isSoon(row)),
  ]
}

/** A public API request (ADR-0042) is requested anew by the partner, not submitted again here. */
const isPublicRequest = (proposal: AgentProposal): boolean =>
  proposal.action_type === 'workshop.public_appointment' || Boolean(proposal.created_by_agent?.startsWith('api_key:'))

/** HUMAN_ONLY work was never approvable, so it is not offered again; nor is a proposal that already has a successor. */
export const isResubmittable = (proposal: AgentProposal): boolean =>
  proposal.status === 'EXPIRED' &&
  proposal.tier !== 'HUMAN_ONLY' &&
  !proposal.resubmitted_as &&
  !isPublicRequest(proposal)

/** Creation time of the expired proposal this one replaces, if any. */
export function resubmittedFromDate(proposal: AgentProposal): string | null {
  const source = proposal.preview_json?.resubmitted_from as { created_at?: unknown } | undefined
  return typeof source?.created_at === 'string' ? source.created_at : null
}
