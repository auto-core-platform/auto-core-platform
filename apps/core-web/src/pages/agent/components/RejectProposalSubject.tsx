import { useTranslation } from 'react-i18next'
import type { AgentProposal } from '@/api/agent-proposals'
import { buildProposalSubject } from '../agent-proposal-subject'
import { resolveProposalAmountTaxBasis } from '../agent-proposal-tax-basis'
import { isLineProposal } from '../proposal-groups'
import { proposalPaletteContext, proposalTitle } from '../proposal-label'
import { resolveAmountEur } from './ApprovalsTab.proposalCard'
import { useFormatMoneyWithTaxBasis } from './ApprovalsTab.proposedLines'

/**
 * The records and sum of a proposal without a workshop order summary, as its card
 * names them. A plain amount wins over the draft sum.
 */
function ContextRows({ proposal, hasAmount }: { proposal: AgentProposal; hasAmount: boolean }) {
  const { t } = useTranslation('agent')
  const subject = buildProposalSubject(proposal, t)
  const sum = hasAmount ? [] : (subject?.facts.filter((fact) => fact.key === 'sum') ?? [])
  return [...(subject?.links ?? []), ...sum].map((row) => (
    <div key={row.key} className="text-muted-foreground">
      {row.label}: {row.value}
    </div>
  ))
}

/** Names the proposal in the reject dialog: title, order (or other records) and amount. */
export function RejectProposalSubject({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
  const summary = proposal.workshop_order_summary
  const order = proposalPaletteContext(proposal)
  const amountEur = resolveAmountEur(proposal, proposal.payload_json ?? {})

  return (
    <div
      className="space-y-1 rounded-md border border-border p-3 text-sm break-words"
      data-testid="reject-proposal-subject"
    >
      <div className="font-semibold text-foreground">{proposalTitle(t, proposal)}</div>
      {order ? (
        <div className="text-muted-foreground">
          {summary?.order_number ? `${t('approvals.orderNumber')}: ` : null}
          {order}
        </div>
      ) : null}
      {summary ? null : <ContextRows proposal={proposal} hasAmount={amountEur != null} />}
      {/* A line title already carries its amount, as on the grouped card. */}
      {amountEur != null && !isLineProposal(proposal) ? (
        <div className="text-muted-foreground">
          {t('approvals.amount')}: {formatMoney(amountEur, resolveProposalAmountTaxBasis(proposal))}
        </div>
      ) : null}
    </div>
  )
}
