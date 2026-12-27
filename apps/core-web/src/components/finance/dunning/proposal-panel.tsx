import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Skeleton } from '@/components/ui/skeleton'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { getErrorMessage } from '@/lib/error-utils'
import { ApproveBar } from './approve-bar'
import { ProposalList } from './proposal-list'
import type { useDunningApproval } from './use-dunning-approval'
import { useProposalRun } from './use-proposal-run'

const ENTITY_REASON_ID = 'dunning-entity-reason'

/** Undo of the last approval, on the page and in Cmd+K as long as its result is shown. */
function UndoButton({ approval }: { approval: ReturnType<typeof useDunningApproval> }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createDunningActions(t), [t])
  const definitions = useMemo(() => [actions.undoApproval], [actions])
  const undo = useStableRun(approval.undo)
  const context = useMemo(() => ({ undo }), [undo])
  const record = useMemo(() => ({}), [])
  usePublishPageActions(definitions, record, context, access)
  return (
    <RegistryActionButton
      className='min-h-11'
      action={actions.undoApproval}
      record={record}
      runContext={context}
      access={access}
      disabled={approval.busy}
    />
  )
}

/** What the last approval wrote, with the undo next to it. */
function ApprovalResult({ approval }: { approval: ReturnType<typeof useDunningApproval> }) {
  const { t } = useTranslation('finance')
  if (!approval.result) return null
  const { notices, dropped } = approval.result
  return (
    <div role='status' className='space-y-2 rounded-lg border p-3 text-sm'>
      <p>{t('dunning.approve.done', { count: notices.length })}</p>
      {dropped.length > 0 ? <p>{t('dunning.approve.dropped', { count: dropped.length })}</p> : null}
      {notices.length > 0 ? <UndoButton approval={approval} /> : null}
    </div>
  )
}

function ProposalError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('finance')
  return (
    <div role='alert' className='space-y-2 text-sm'>
      <p>{getErrorMessage(error, t('dunning.proposal.loadFailed'))}</p>
      <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onRetry}>
        {t('dunning.retry')}
      </Button>
    </div>
  )
}

export function ProposalPanel({ legalEntityId }: { legalEntityId: string }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createDunningActions(t), [t])
  const { query, requested, approval, deselected, toggle, createProposal } = useProposalRun(legalEntityId)
  useActionParamOpen(ENTITY_ACTION_IDS.dunningCreateProposal, createProposal)
  const entityReason = legalEntityId === '' ? t('dunning.proposal.noLegalEntity') : null

  return (
    <div className='space-y-3'>
      <RegistryActionButton
        className='min-h-11'
        variant={query.data ? 'outline' : 'default'}
        action={actions.createProposal}
        record={{}}
        runContext={{ createProposal }}
        access={access}
        loading={query.isFetching}
        disabled={legalEntityId === ''}
        aria-describedby={entityReason ? ENTITY_REASON_ID : undefined}
      />
      <DisabledReason id={ENTITY_REASON_ID} reason={entityReason} />
      <ApprovalResult approval={approval} />
      {query.isError ? <ProposalError error={query.error} onRetry={() => void query.refetch()} /> : null}
      {requested && query.isPending && !query.isError ? <Skeleton className='h-24 w-full' /> : null}
      {query.data ? <ProposalList proposal={query.data} deselected={deselected} onToggle={toggle} /> : null}
      {query.data?.notices.length ? (
        <ApproveBar proposal={query.data} deselected={deselected} approval={approval} />
      ) : null}
    </div>
  )
}
