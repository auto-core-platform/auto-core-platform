import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { RotateCcw } from 'lucide-react'

import type { AgentProposal } from '@/api/agent-proposals'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { formatDateTime } from '@/lib/format'
import { expiresToday, isExpiringSoon, resubmittedFromDate } from '../proposal-expiry'
import { isLockedOrderProposal } from '../proposal-reason'
import { isOtherSiteProposal, isRoleBlockedProposal } from '../proposal-groups'
import { useDecisionButton } from './use-decision-button'
import { useResubmitProposal } from './use-resubmit-proposal'
import { SwitchSiteButton } from './ApprovalsTab.switchSite'

/** When a proposal lapses or lapsed, with a warning on the last day, and where a resubmitted one came from. */
export function ExpiryInfo({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const source = resubmittedFromDate(proposal)
  return (
    <>
      {proposal.status === 'PENDING' && proposal.expires_at ? (
        <span className="text-warning" data-testid={`expires-at-${proposal.id}`}>
          {t('approvals.expiresAt')}: {formatDateTime(proposal.expires_at)}
        </span>
      ) : null}
      {proposal.status === 'EXPIRED' && proposal.expires_at ? (
        <span data-testid={`expired-at-${proposal.id}`}>
          {t('approvals.expiredAt')}: {formatDateTime(proposal.expires_at)}
        </span>
      ) : null}
      {isExpiringSoon(proposal) ? (
        <span data-testid={`expiring-soon-${proposal.id}`}>
          <StatusBadge
            status="WAITING"
            label={expiresToday(proposal) ? t('approvals.expiresToday') : t('approvals.expiresTomorrow')}
          />
        </span>
      ) : null}
      {source ? (
        <span data-testid={`resubmitted-from-${proposal.id}`}>
          {t('approvals.resubmittedFrom', { date: formatDateTime(source) })}
        </span>
      ) : null}
    </>
  )
}

function useBlockedReason(proposal: AgentProposal): string | null {
  const { t } = useTranslation('agent')
  if (isRoleBlockedProposal(proposal)) return t('approvals.resubmitRoleBlocked')
  if (isLockedOrderProposal(proposal)) return t('approvals.resubmitLocked')
  return isOtherSiteProposal(proposal) ? t('approvals.resubmitOtherSite') : null
}

/** "Submit again" of an expired proposal: the registry child action of that proposal, the same entry Cmd+K offers. */
export function ResubmitProposalAction({ proposal }: { proposal: AgentProposal }) {
  const { resubmitMutation, handleResubmit: onResubmit } = useResubmitProposal()
  const pending = resubmitMutation.isPending
  const { t, access, definitions, record, runContext } = useDecisionButton({ proposal, onDecide: onResubmit })
  const reason = useBlockedReason(proposal)
  const reasonId = useId()
  return (
    <div className="flex flex-wrap items-start gap-2">
      <div className="space-y-1">
        <RegistryActionByIdButton
          definitions={definitions.resubmitList}
          actionId={lineRemoveChildId(ENTITY_ACTION_IDS.agentProposalResubmit, proposal.id)}
          record={record}
          runContext={runContext}
          access={access}
          variant="default"
          size="sm"
          label={t('approvals.resubmit')}
          icon={RotateCcw}
          iconClassName="mr-1.5"
          loading={pending}
          disabled={pending || reason !== null}
          whenUnavailable="disable"
          className="min-h-11 md:min-h-9"
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          data-testid={`resubmit-btn-${proposal.id}`}
        />
        <DisabledReason id={reasonId} reason={reason} />
      </div>
      {isOtherSiteProposal(proposal) ? (
        <SwitchSiteButton
          siteId={proposal.workshop_order_summary?.site_id}
          siteName={proposal.workshop_order_summary?.site_name}
          proposalId={proposal.id}
        />
      ) : null}
    </div>
  )
}

/** An expired proposal that was submitted again: says so, and leads to the open list while the new one waits. */
export function ResubmittedState({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`resubmitted-${proposal.id}`}>
      <span className="text-sm text-muted-foreground">{t('approvals.resubmitted')}</span>
      {proposal.resubmitted_as?.status === 'PENDING' ? (
        <Button asChild variant="outline" size="sm" className="min-h-11 md:min-h-9">
          <Link to={APP_ROUTE_PATHS.agentSupervision}>{t('approvals.openProposals')}</Link>
        </Button>
      ) : null}
    </div>
  )
}
