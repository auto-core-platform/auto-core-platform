import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  fetchDunningProposal,
  useApproveDunning,
  useUndoDunningApproval,
  type DunningApproval,
  type DunningProposal,
} from '@/api/dunning'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import { formatCurrency } from '@/lib/utils'
import { approvalSummary, exclusionsOf } from './proposal-selection'

/**
 * Approval in two explicit steps: the server computes what the selection gives, the dialog shows the
 * number of notices and their total, and only the confirmation writes them.
 */
export function useDunningApproval(onApproved: () => void) {
  const { t } = useTranslation('finance')
  const approval = useApproveDunning()
  const undoApproval = useUndoDunningApproval()
  const [preparing, setPreparing] = useState(false)
  const [result, setResult] = useState<DunningApproval | null>(null)

  const undo = async (done: DunningApproval) => {
    try {
      await undoApproval.mutateAsync({
        ids: done.notices.map((notice) => notice.id),
        reason: t('dunning.approve.undoReason'),
      })
      setResult(null)
      toast.success(t('dunning.approve.undone'))
      onApproved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.approve.undoFailed')))
    }
  }

  const write = async (legalEntityId: string, positions: ReturnType<typeof approvalSummary>['positions']) => {
    try {
      const done = await approval.mutateAsync({ key: generateId(), body: { legalEntityId, positions } })
      setResult(done)
      if (done.notices.length > 0) {
        toastSuccessWithUndo(
          t('dunning.approve.done', { count: done.notices.length }),
          t('dunning.approve.undo'),
          () => void undo(done),
        )
      }
      onApproved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.approve.failed')))
    }
  }

  const start = async (proposal: DunningProposal, deselected: ReadonlySet<string>) => {
    setPreparing(true)
    try {
      const preview = await fetchDunningProposal(proposal.legalEntityId, exclusionsOf(proposal, deselected))
      const summary = approvalSummary(preview)
      if (summary.positions.length === 0) {
        toast.info(t('dunning.proposal.empty'))
        onApproved()
        return
      }
      requestEntityActionConfirm({
        title: t('dunning.approve.confirmTitle'),
        description: t('dunning.approve.confirmDescription', {
          count: summary.notices,
          total: formatCurrency(summary.total, 'EUR'),
        }),
        confirmLabel: t('dunning.approve.action'),
        onConfirm: () => void write(proposal.legalEntityId, summary.positions),
      })
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.proposal.loadFailed')))
    } finally {
      setPreparing(false)
    }
  }

  return {
    start,
    result,
    undo: () => (result ? void undo(result) : undefined),
    reset: () => setResult(null),
    busy: preparing || approval.isPending || undoApproval.isPending,
  }
}
