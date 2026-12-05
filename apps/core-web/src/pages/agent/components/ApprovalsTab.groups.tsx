import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import {
  agentProposalBatchChildId,
  AGENT_PROPOSAL_BATCH_SELECTION_SEGMENT,
} from '@/features/actions/agent-proposal-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { resolveProposalAmountTaxBasis } from '../agent-proposal-tax-basis'
import type { ProposalGroup } from '../proposal-groups'
import { useFormatMoneyWithTaxBasis } from './ApprovalsTab.proposedLines'
import type { useBatchApproval } from './use-batch-approval'

type Batch = ReturnType<typeof useBatchApproval>

const sumEur = (group: ProposalGroup) =>
  group.proposals.reduce(
    (sum, proposal) => sum + (proposal.effective_summary?.amount_eur ?? 0),
    0,
  )

/** The tax basis all lines share; none when they differ, so the sum never claims a wrong net/gross. */
function commonBasis(group: ProposalGroup) {
  const bases = new Set(group.proposals.map(resolveProposalAmountTaxBasis))
  return bases.size === 1 ? [...bases][0] : null
}

export function BatchSelectionBar({ batch }: { batch: Batch }) {
  const { t } = useTranslation('agent')
  const { selection } = batch
  if (selection.size === 0) return null
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3"
      data-testid="batch-selection-bar"
    >
      <span className="text-sm font-medium" aria-live="polite">
        {t('approvals.batch.selectedCount', { count: selection.size })}
      </span>
      <RegistryActionByIdButton
        definitions={batch.definitions}
        actionId={agentProposalBatchChildId(AGENT_PROPOSAL_BATCH_SELECTION_SEGMENT)}
        record={batch.record}
        runContext={batch.runContext}
        access={batch.access}
        variant="default"
        loading={batch.isPending}
        className="min-h-11 md:min-h-9"
        label={t('approvals.batch.approveSelectedShort')}
        data-testid="batch-approve-selected"
      />
      <RegistryActionByIdButton
        definitions={batch.definitions}
        actionId={ENTITY_ACTION_IDS.agentProposalClearSelection}
        record={batch.record}
        runContext={batch.runContext}
        access={batch.access}
        variant="ghost"
        showIcon={false}
        className="min-h-11 md:min-h-9"
        data-testid="batch-clear-selection"
      />
    </div>
  )
}

export function ProposalGroupSection({
  group,
  batch,
  children,
}: {
  group: ProposalGroup
  batch: Batch
  children: ReactNode
}) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
  const summary = group.summary
  const approvable = batch.record.groups.find((entry) => entry.key === group.key)?.ids.length ?? 0

  return (
    <section
      className="space-y-3 rounded-xl border border-border bg-muted/30 p-3"
      aria-label={t('approvals.batch.groupLabel', { order: summary?.order_number ?? group.key.slice(0, 8) })}
      data-testid={`proposal-group-${group.key}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-2">
        <div className="min-w-0 space-y-0.5" data-testid={`proposal-group-header-${group.key}`}>
          <div className="break-words text-sm font-semibold text-foreground">
            {summary?.order_number ?? t('approvals.orderNumberMissing')}
            {' · '}
            {summary?.customer_name ?? t('approvals.dealerStock')}
          </div>
          <div className="break-words text-xs text-muted-foreground">
            {[summary?.vehicle_description, summary?.vehicle_registration]
              .filter(Boolean)
              .join(' · ') || t('approvals.vehicleMissing')}
          </div>
          <div
            className="text-xs font-semibold text-foreground"
            data-testid={`proposal-group-total-${group.key}`}
          >
            {t('approvals.batch.groupTotal', { count: group.proposals.length })}:{' '}
            <span className="font-mono">{formatMoney(sumEur(group), commonBasis(group))}</span>
          </div>
        </div>
        {approvable > 0 ? (
          <RegistryActionByIdButton
            definitions={batch.definitions}
            actionId={agentProposalBatchChildId(group.key)}
            record={batch.record}
            runContext={batch.runContext}
            access={batch.access}
            variant="default"
            loading={batch.isPending}
            className="min-h-11 bg-success text-primary-foreground hover:bg-success/90 md:min-h-9"
            label={t('approvals.batch.approveGroup', { count: approvable })}
            data-testid={`approve-group-${group.key}`}
          />
        ) : null}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}
