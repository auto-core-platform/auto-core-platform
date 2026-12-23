import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { AgentProposal } from '@/api/agent-proposals'
import { parseCustomerProposalDuplicates } from '../agent-proposal-customer-preview'
import { isCustomerProposalAction } from './ApprovalsTab.customerChangePreview'

/** "This phone number / UID already exists" on a pending customer proposal of the assistant (AUT-2822). */
export function ProposalDuplicateHint({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  if (proposal.status !== 'PENDING' || !isCustomerProposalAction(proposal.action_type)) return null
  const duplicates = parseCustomerProposalDuplicates(proposal.preview_json)
  if (duplicates.length === 0) return null
  return (
    <div className="space-y-2 rounded-md border border-warning/50 p-3 text-sm" data-testid={`proposal-duplicate-${proposal.id}`}>
      {duplicates.map((duplicate) => (
        <div key={duplicate.customerId} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-medium">{t(`duplicateHint.${duplicate.reason}`, { initials: duplicate.initials })}</p>
          <Button asChild variant="outline" className="min-h-11 shrink-0">
            <Link to={`/customers/${duplicate.customerId}`}>{t('duplicateHint.open')}</Link>
          </Button>
        </div>
      ))}
    </div>
  )
}
