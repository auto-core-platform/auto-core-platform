import { useTranslation } from 'react-i18next'
import { AlertDialog } from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'
import { CompletionDialogContent } from './CompletionDialogContent'
import { useUnsentStep } from './useUnsentStep'
import type { UnsentWork } from '../unsent-work'

type CompleteTaskDialogProps = {
  open: boolean
  pending: boolean
  savingNotes: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  /** Photos and notes the advisor has not got yet. */
  unsent?: UnsentWork
  reportPending?: boolean
  onSendAndFinish?: (text: string) => void
}

const NOTHING_UNSENT: UnsentWork = { notes: '', sentText: null, fileCount: 0, uploading: false }

function OpenCompleteDialog(props: Omit<CompleteTaskDialogProps, 'onOpenChange'>) {
  const { t } = useTranslation('workshop')
  const unsentStep = useUnsentStep({
    ...(props.unsent ?? NOTHING_UNSENT),
    open: props.open,
    pending: props.pending,
    reportPending: props.reportPending ?? false,
    onConfirm: props.onConfirm,
    onSendAndFinish: (text) => props.onSendAndFinish?.(text),
  })
  const view = unsentStep ?? {
    lines: [],
    actions: [{ label: t('mechanic.taskDetail.complete.confirm'), onClick: props.onConfirm, disabled: props.pending || props.reportPending }],
  }

  return <CompletionDialogContent view={view} savingNotes={props.savingNotes} />
}

export function CompleteTaskDialog(props: CompleteTaskDialogProps) {
  // A send that finishes the task must not be cancelled half way.
  const locked = props.savingNotes || Boolean(props.reportPending)
  return (
    <AlertDialog open={props.open} onOpenChange={lockedWhile(locked, props.onOpenChange)}>
      <OpenCompleteDialog
        open={props.open}
        pending={props.pending}
        savingNotes={locked}
        onConfirm={props.onConfirm}
        unsent={props.unsent}
        reportPending={props.reportPending}
        onSendAndFinish={props.onSendAndFinish}
      />
    </AlertDialog>
  )
}
