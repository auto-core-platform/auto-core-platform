import { useRef } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useMechanicTaskChecklist } from '@/api/mechanic'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'
import { CompleteTaskDialog } from './CompleteTaskDialog'
import { appendDefectLines, focusChecklistItem, summarizeChecklist } from '../completion-gate'

const REASON_ID = 'complete-task-reason'

type ChecklistCompleteTaskDialogProps = {
  taskId: string
  open: boolean
  pending: boolean
  savingNotes: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  /** The finding notes; defect lines are added to them before they go to the advisor. */
  notesValue: string
  /** Text of the latest finding the advisor got. */
  sentText: string | null
  reportPending: boolean
  uploading: boolean
  onReport: (text: string) => void
}

type FooterAction = {
  label: string
  onClick: () => void
  variant?: 'outline'
  disabled?: boolean
}

type GateView = {
  lines: string[]
  actions: FooterAction[]
  reason?: string
}

type Translate = TFunction<'workshop'>
type Summary = ReturnType<typeof summarizeChecklist>
type GoTo = (itemId: string, control: 'verdict' | 'note') => void

function statusLine(t: Translate, { total, openCount, defects }: Summary): string {
  const points =
    openCount > 0
      ? t('mechanic.taskDetail.complete.openPoints', { open: openCount, total })
      : t('mechanic.taskDetail.complete.allAnswered', { total })
  if (defects.length === 0) return points
  return `${points}, ${t('mechanic.taskDetail.complete.defects', { count: defects.length })}`
}

/** The view while the server would refuse: the only action leads to what is missing. */
function missingView(t: Translate, summary: Summary, goTo: GoTo): GateView | null {
  const { firstOpenId, firstDefectWithoutNoteId } = summary
  if (firstOpenId) {
    return {
      lines: [statusLine(t, summary)],
      actions: [{ label: t('mechanic.taskDetail.complete.goToOpen'), onClick: () => goTo(firstOpenId, 'verdict') }],
    }
  }
  if (firstDefectWithoutNoteId) {
    return {
      lines: [statusLine(t, summary), t('mechanic.taskDetail.complete.noteMissing')],
      actions: [{ label: t('mechanic.taskDetail.complete.addNote'), onClick: () => goTo(firstDefectWithoutNoteId, 'note') }],
    }
  }
  return null
}

/** Everything is answered and noted: complete, after the defects were sent to the advisor or declined. */
function readyView(t: Translate, summary: Summary, props: ChecklistCompleteTaskDialogProps, confirm: FooterAction): GateView {
  const defectLines = summary.defects.map((item) =>
    t('mechanic.taskDetail.complete.defectLine', { label: item.label_snapshot, note: item.notes?.trim() }),
  )
  if (defectLines.every((line) => props.sentText?.includes(line))) {
    return { lines: [statusLine(t, summary)], actions: [confirm] }
  }
  return {
    lines: [statusLine(t, summary), ...defectLines],
    reason: props.uploading ? t('mechanic.taskDetail.complete.uploading') : undefined,
    actions: [
      { ...confirm, label: t('mechanic.taskDetail.complete.skipReport'), variant: 'outline' },
      {
        label: t('mechanic.taskDetail.complete.sendReport'),
        onClick: () => props.onReport(appendDefectLines(props.notesValue, defectLines)),
        disabled: [props.uploading, props.reportPending, props.pending].some(Boolean),
      },
    ],
  }
}

/** §57a completion: states what is open and only offers the next step that the server would accept. */
function useGateView(props: ChecklistCompleteTaskDialogProps, goTo: GoTo): GateView {
  const { t } = useTranslation('workshop')
  const { data, isError } = useMechanicTaskChecklist(props.taskId)
  const confirm: FooterAction = { label: t('mechanic.taskDetail.complete.confirm'), onClick: props.onConfirm, disabled: props.pending }

  if (!data) {
    const reason = isError
      ? t('mechanic.taskDetail.complete.checklistFailed')
      : t('mechanic.taskDetail.complete.checklistLoading')
    return { lines: [], reason, actions: [{ ...confirm, disabled: true }] }
  }

  const summary = summarizeChecklist(data.items)
  return missingView(t, summary, goTo) ?? readyView(t, summary, props, confirm)
}

function OpenChecklistDialog(props: ChecklistCompleteTaskDialogProps) {
  const { t } = useTranslation('workshop')
  const focusTarget = useRef<{ itemId: string; control: 'verdict' | 'note' } | null>(null)
  const view = useGateView(props, (itemId, control) => {
    focusTarget.current = { itemId, control }
    props.onOpenChange(false)
  })

  return (
    <AlertDialogContent
      onCloseAutoFocus={(event) => {
        const target = focusTarget.current
        if (!target) return
        focusTarget.current = null
        // Keep the focus on the checklist point instead of handing it back to "Abschließen".
        event.preventDefault()
        focusChecklistItem(target.itemId, target.control)
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{t('mechanic.taskDetail.complete.title')}</AlertDialogTitle>
        <AlertDialogDescription className="sr-only">{t('mechanic.taskDetail.complete.message')}</AlertDialogDescription>
      </AlertDialogHeader>
      <div className="space-y-1 text-sm">
        {view.lines.map((line) => (
          <p key={line} className="break-words">{line}</p>
        ))}
      </div>
      {/* Up to three long buttons: they wrap instead of running past the dialog. */}
      <AlertDialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
        <AlertDialogCancel className="min-h-11" disabled={props.savingNotes}>{t('actions.cancel')}</AlertDialogCancel>
        {view.actions.map((action) => (
          <Button
            key={action.label}
            variant={action.variant}
            className="min-h-11"
            disabled={action.disabled}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, action.disabled ? view.reason : undefined)}
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ))}
      </AlertDialogFooter>
      <DisabledReason id={REASON_ID} reason={view.reason} className="text-right" />
    </AlertDialogContent>
  )
}

export function ChecklistCompleteTaskDialog(props: ChecklistCompleteTaskDialogProps) {
  return (
    <AlertDialog open={props.open} onOpenChange={lockedWhile(props.savingNotes, props.onOpenChange)}>
      <OpenChecklistDialog {...props} />
    </AlertDialog>
  )
}

/** The complete dialog of a task: tasks with a §57a checklist get the checklist gate. */
export function TaskCompleteDialog({
  hasChecklist,
  ...props
}: ChecklistCompleteTaskDialogProps & { hasChecklist: boolean }) {
  return hasChecklist ? <ChecklistCompleteTaskDialog {...props} /> : <CompleteTaskDialog {...props} />
}
