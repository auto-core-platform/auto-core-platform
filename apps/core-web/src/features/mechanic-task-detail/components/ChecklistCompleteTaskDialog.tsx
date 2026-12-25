import { useRef } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useMechanicTaskChecklist } from '@/api/mechanic'
import { AlertDialog } from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'
import { CompleteTaskDialog } from './CompleteTaskDialog'
import { CompletionDialogContent, type CompletionAction, type CompletionView } from './CompletionDialogContent'
import { useUnsentStep } from './useUnsentStep'
import { appendDefectLines, focusChecklistItem, summarizeChecklist } from '../completion-gate'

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
  /** Attached files no finding carries yet (AUT-4463). */
  unsentFileCount?: number
  onSendAndFinish?: (text: string) => void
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
function missingView(t: Translate, summary: Summary, goTo: GoTo): CompletionView | null {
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
function readyView(
  t: Translate,
  summary: Summary,
  props: ChecklistCompleteTaskDialogProps,
  confirm: CompletionAction,
  unsentStep: CompletionView | null,
): CompletionView {
  const defectLines = summary.defects.map((item) =>
    t('mechanic.taskDetail.complete.defectLine', { label: item.label_snapshot, note: item.notes?.trim() }),
  )
  if (defectLines.every((line) => props.sentText?.includes(line))) {
    if (!unsentStep) return { lines: [statusLine(t, summary)], actions: [confirm] }
    return { ...unsentStep, lines: [statusLine(t, summary), ...unsentStep.lines] }
  }
  // Sending the defects also carries the open files and notes.
  const skipLabel = unsentStep
    ? t('mechanic.taskDetail.complete.unsent.finishWithout')
    : t('mechanic.taskDetail.complete.skipReport')
  return {
    lines: [statusLine(t, summary), ...defectLines, ...(unsentStep?.lines ?? [])],
    reason: props.uploading ? t('mechanic.taskDetail.complete.uploading') : undefined,
    actions: [
      // Finishing now would drop a running upload, or overtake a running send.
      { ...confirm, label: skipLabel, variant: 'outline', disabled: confirm.disabled || props.uploading },
      {
        label: t('mechanic.taskDetail.complete.sendReport'),
        onClick: () => props.onReport(appendDefectLines(props.notesValue, defectLines)),
        disabled: [props.uploading, props.reportPending, props.pending].some(Boolean),
      },
    ],
  }
}

/** §57a completion: states what is open and only offers the next step that the server would accept. */
function useGateView(props: ChecklistCompleteTaskDialogProps, goTo: GoTo): CompletionView {
  const { t } = useTranslation('workshop')
  const { data, isError } = useMechanicTaskChecklist(props.taskId)
  const confirm: CompletionAction = { label: t('mechanic.taskDetail.complete.confirm'), onClick: props.onConfirm, disabled: props.pending || props.reportPending }
  const unsentStep = useUnsentStep({
    open: props.open,
    notes: props.notesValue,
    sentText: props.sentText,
    fileCount: props.unsentFileCount ?? 0,
    uploading: props.uploading,
    pending: props.pending,
    reportPending: props.reportPending,
    onConfirm: props.onConfirm,
    onSendAndFinish: (text) => props.onSendAndFinish?.(text),
  })

  if (!data) {
    const reason = isError
      ? t('mechanic.taskDetail.complete.checklistFailed')
      : t('mechanic.taskDetail.complete.checklistLoading')
    return { lines: [], reason, actions: [{ ...confirm, disabled: true }] }
  }

  const summary = summarizeChecklist(data.items)
  return missingView(t, summary, goTo) ?? readyView(t, summary, props, confirm, unsentStep)
}

function OpenChecklistDialog(props: ChecklistCompleteTaskDialogProps) {
  const focusTarget = useRef<{ itemId: string; control: 'verdict' | 'note' } | null>(null)
  const view = useGateView(props, (itemId, control) => {
    focusTarget.current = { itemId, control }
    props.onOpenChange(false)
  })

  return (
    <CompletionDialogContent
      view={view}
      savingNotes={props.savingNotes}
      onCloseAutoFocus={(event) => {
        const target = focusTarget.current
        if (!target) return
        focusTarget.current = null
        // Keep the focus on the checklist point instead of handing it back to "Abschließen".
        event.preventDefault()
        focusChecklistItem(target.itemId, target.control)
      }}
    />
  )
}

export function ChecklistCompleteTaskDialog(props: ChecklistCompleteTaskDialogProps) {
  // A send that finishes the task must not be cancelled half way.
  const locked = props.savingNotes || props.reportPending
  return (
    <AlertDialog open={props.open} onOpenChange={lockedWhile(locked, props.onOpenChange)}>
      <OpenChecklistDialog {...props} savingNotes={locked} />
    </AlertDialog>
  )
}

/** The complete dialog of a task: tasks with a §57a checklist get the checklist gate. */
export function TaskCompleteDialog({
  hasChecklist,
  ...props
}: ChecklistCompleteTaskDialogProps & { hasChecklist: boolean }) {
  if (hasChecklist) return <ChecklistCompleteTaskDialog {...props} />
  const unsent = {
    notes: props.notesValue,
    sentText: props.sentText,
    fileCount: props.unsentFileCount ?? 0,
    uploading: props.uploading,
  }
  return <CompleteTaskDialog {...props} unsent={unsent} />
}
