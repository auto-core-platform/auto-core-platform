import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useDunningProposal } from '@/api/dunning'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Skeleton } from '@/components/ui/skeleton'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { ProposalList } from './proposal-list'
import { MAX_APPROVAL_POSITIONS, selectedCount } from './proposal-selection'
import { useDunningApproval } from './use-dunning-approval'

const APPROVE_REASON_ID = 'dunning-approve-reason'
const ENTITY_REASON_ID = 'dunning-entity-reason'

function approveReason(t: (key: 'dunning.approve.noneSelected' | 'dunning.approve.tooMany') => string, selected: number) {
  if (selected === 0) return t('dunning.approve.noneSelected')
  return selected > MAX_APPROVAL_POSITIONS ? t('dunning.approve.tooMany') : null
}

/** What the last approval wrote, with the undo next to it. */
function ApprovalResult({ approval }: { approval: ReturnType<typeof useDunningApproval> }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createDunningActions(t), [t])
  if (!approval.result) return null
  const { notices, dropped } = approval.result
  return (
    <div role='status' className='space-y-2 rounded-lg border p-3 text-sm'>
      <p>{t('dunning.approve.done', { count: notices.length })}</p>
      {dropped.length > 0 ? <p>{t('dunning.approve.dropped', { count: dropped.length })}</p> : null}
      {notices.length > 0 ? (
        <RegistryActionButton
          className='min-h-11'
          action={actions.undoApproval}
          record={{}}
          runContext={{ undo: approval.undo }}
          access={access}
          disabled={approval.busy}
        />
      ) : null}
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
  // The proposal is only computed once someone asked for it.
  const [requested, setRequested] = useState(false)
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set())
  const query = useDunningProposal(legalEntityId, requested)
  const approval = useDunningApproval(() => {
    setDeselected(new Set())
    void query.refetch()
  })

  const createProposal = useCallback(() => {
    setDeselected(new Set())
    approval.reset()
    setRequested(true)
    if (requested) void query.refetch()
  }, [approval, query, requested])
  useActionParamOpen(ENTITY_ACTION_IDS.dunningCreateProposal, createProposal)

  const toggle = (ids: readonly string[], selected: boolean) =>
    setDeselected((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (selected) next.delete(id)
        else next.add(id)
      }
      return next
    })

  const selected = selectedCount(query.data, deselected)
  const entityReason = legalEntityId === '' ? t('dunning.proposal.noLegalEntity') : null
  const reason = query.data?.notices.length ? approveReason(t, selected) : null
  const approve = useStableRun(() => {
    if (query.data) void approval.start(query.data, deselected)
  })
  const run = useMemo(() => ({ approve }), [approve])
  const enabledCount = reason ? 0 : selected
  const record = useMemo(() => ({ selected: enabledCount }), [enabledCount])
  const definitions = useMemo(() => [actions.approve], [actions])
  usePublishPageActions(definitions, record, run, access)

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
        <div>
          <RegistryActionButton
            className='min-h-11 w-full sm:w-auto'
            variant='default'
            action={actions.approve}
            record={record}
            runContext={run}
            access={access}
            loading={approval.busy}
            whenUnavailable='disable'
            aria-describedby={reason ? APPROVE_REASON_ID : undefined}
          />
          <DisabledReason id={APPROVE_REASON_ID} reason={reason} className='mt-1' />
        </div>
      ) : null}
    </div>
  )
}
