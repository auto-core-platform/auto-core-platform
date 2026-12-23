import { useTranslation } from 'react-i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import { formatCurrency, formatPercent } from '@/lib/format'

/** The estimate the customer has against the order total after approval (AUT-2802). */
export function EstimateImpactNotice({
  summary,
  testId,
}: {
  summary: AgentProposal['workshop_order_summary']
  testId: string
}) {
  const { t } = useTranslation('agent')
  const impact = summary?.estimate_impact
  if (!impact) return null
  const estimate = Number(impact.estimate_gross)
  const next = Number(impact.new_gross)
  const change = estimate > 0 ? Math.round(((next - estimate) / estimate) * 100) : null
  const values = {
    estimate: formatCurrency(estimate),
    next: formatCurrency(next),
    delta: change === null ? '—' : `${change > 0 ? '+' : ''}${formatPercent(change)}`.replace(/\s/g, '\u00a0'),
  }
  return (
    <div
      role="note"
      className="rounded-md border border-border border-l-4 border-l-warning bg-card px-3 py-1.5 text-xs font-semibold text-foreground"
      data-testid={testId}
    >
      <p>{impact.status === 'SENT' ? t('approvals.impact.sent', values) : t('approvals.impact.approved', values)}</p>
      {impact.over_threshold ? <p className="text-warning">{t('approvals.impact.overThreshold')}</p> : null}
    </div>
  )
}

/** The notice on a single card of an open line proposal. */
export function ProposalEstimateImpact({ proposal, hidden }: { proposal: AgentProposal; hidden: boolean }) {
  if (hidden || proposal.status !== 'PENDING') return null
  return <EstimateImpactNotice summary={proposal.workshop_order_summary} testId={`estimate-impact-${proposal.id}`} />
}

/** Shown on an open line proposal whose line the order already holds. */
export function DuplicateLineHint({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  if (proposal.status !== 'PENDING' || !proposal.duplicates_order_line) return null
  return (
    <p className="text-xs font-semibold text-warning" data-testid={`duplicate-line-${proposal.id}`}>
      {t('approvals.impact.duplicate')}
    </p>
  )
}
