import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { DunningProposal } from '@/api/dunning'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { MAX_APPROVAL_POSITIONS, selectedCount } from './proposal-selection'
import type { useDunningApproval } from './use-dunning-approval'

const APPROVE_REASON_ID = 'dunning-approve-reason'

function approveReason(t: (key: 'dunning.approve.noneSelected' | 'dunning.approve.tooMany') => string, selected: number) {
  if (selected === 0) return t('dunning.approve.noneSelected')
  return selected > MAX_APPROVAL_POSITIONS ? t('dunning.approve.tooMany') : null
}

type Props = {
  proposal: DunningProposal
  deselected: ReadonlySet<string>
  approval: ReturnType<typeof useDunningApproval>
}

/** The approve button of a proposal with something in it, also offered in Cmd+K. */
export function ApproveBar({ proposal, deselected, approval }: Props) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createDunningActions(t), [t])
  const selected = selectedCount(proposal, deselected)
  const reason = approveReason(t, selected)
  const approve = useStableRun(() => void approval.start(proposal, deselected))
  const run = useMemo(() => ({ approve }), [approve])
  const enabledCount = reason ? 0 : selected
  const record = useMemo(() => ({ selected: enabledCount }), [enabledCount])
  const definitions = useMemo(() => [actions.approve], [actions])
  usePublishPageActions(definitions, record, run, access)

  return (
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
  )
}
