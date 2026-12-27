import type { DunningProposal, ProposalExclusions } from '@/api/dunning'

/** The approval takes at most this many invoices in one request. */
export const MAX_APPROVAL_POSITIONS = 500

export function selectedCount(proposal: DunningProposal | undefined, deselected: ReadonlySet<string>): number {
  if (!proposal) return 0
  return proposal.notices.reduce(
    (sum, notice) => sum + notice.positions.filter((position) => !deselected.has(position.invoiceId)).length,
    0,
  )
}

/** A wholly deselected customer goes by its id, which keeps the request short. */
export function exclusionsOf(proposal: DunningProposal, deselected: ReadonlySet<string>): ProposalExclusions {
  const customerIds: string[] = []
  const invoiceIds: string[] = []
  for (const notice of proposal.notices) {
    const out = notice.positions.filter((position) => deselected.has(position.invoiceId))
    if (out.length === notice.positions.length) customerIds.push(notice.customerId)
    else invoiceIds.push(...out.map((position) => position.invoiceId))
  }
  return { customerIds, invoiceIds }
}

/** What the approval will create: the notices and the sum printed on them. */
export function approvalSummary(preview: DunningProposal) {
  const cents = preview.notices.reduce(
    (sum, notice) => sum + Math.round(Number(notice.outstandingTotal) * 100) + Math.round(Number(notice.feeTotal) * 100),
    0,
  )
  return {
    notices: preview.notices.length,
    total: cents / 100,
    positions: preview.notices.flatMap((notice) =>
      notice.positions.map((position) => ({ invoiceId: position.invoiceId, level: position.level })),
    ),
  }
}
