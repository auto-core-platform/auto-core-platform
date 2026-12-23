import { useTranslation } from 'react-i18next'
import type { AgentProposal } from '@/api/agent-proposals'
import { resolveProposalAmountTaxBasis } from '../agent-proposal-tax-basis'
import { proposalPaletteContext, proposalTitle } from '../proposal-label'
import { resolveAmountEur } from './ApprovalsTab.proposalCard'
import { useFormatMoneyWithTaxBasis } from './ApprovalsTab.proposedLines'

/** Names the proposal in the reject dialog: title, order and amount. */
export function RejectProposalSubject({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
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
          {t('approvals.orderNumber')}: {order}
        </div>
      ) : null}
      {amountEur != null ? (
        <div className="text-muted-foreground">
          {t('approvals.amount')}: {formatMoney(amountEur, resolveProposalAmountTaxBasis(proposal))}
        </div>
      ) : null}
    </div>
  )
}
