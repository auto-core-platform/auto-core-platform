import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { summarizeUnsentWork, textToSend, type UnsentWork } from '../unsent-work'
import type { CompletionAction } from './CompletionDialogContent'

export type UnsentStepInput = UnsentWork & {
  open: boolean
  pending: boolean
  reportPending: boolean
  onConfirm: () => void
  /** Sends the finding with this text and finishes the task only if that worked. */
  onSendAndFinish: (text: string) => void
}

function blockedReason(t: TFunction<'workshop'>, uploading: boolean, textMissing: boolean): string | undefined {
  if (uploading) return t('mechanic.taskDetail.complete.uploading')
  return textMissing ? t('mechanic.taskDetail.complete.unsent.textMissing') : undefined
}

function summaryLine(t: TFunction<'workshop'>, fileCount: number, note: boolean): string {
  const items = [
    fileCount > 0 ? t('mechanic.taskDetail.complete.unsent.files', { count: fileCount }) : null,
    note ? t('mechanic.taskDetail.complete.unsent.note') : null,
  ].filter(Boolean)
  return t('mechanic.taskDetail.complete.unsent.line', { items: items.join(', ') })
}

/** The finish dialog's step for unsent work; `null` when nothing is left behind. */
export function useUnsentStep(input: UnsentStepInput) {
  const { t } = useTranslation('workshop')
  const [addedText, setAddedText] = useState('')
  const { note, any, needsText } = summarizeUnsentWork(input)
  // The line ends with the dialog, and once a send has moved it into the notes (it must not go out twice).
  if (addedText && (!input.open || !needsText)) setAddedText('')
  if (!any) return null

  const textMissing = needsText && !addedText.trim()
  const busy = input.pending || input.reportPending
  const actions: CompletionAction[] = [
    {
      label: t('mechanic.taskDetail.complete.unsent.finishWithout'),
      variant: 'outline',
      // Finishing now would also drop the upload that is still running.
      disabled: busy || input.uploading,
      onClick: input.onConfirm,
    },
    {
      label: t('mechanic.taskDetail.complete.unsent.sendAndFinish'),
      disabled: busy || input.uploading || textMissing,
      onClick: () => input.onSendAndFinish(textToSend(input.notes, needsText ? addedText : '')),
    },
  ]

  return {
    lines: input.fileCount > 0 || note ? [summaryLine(t, input.fileCount, note)] : [],
    reason: blockedReason(t, input.uploading, textMissing),
    actions,
    textField: needsText ? { value: addedText, onChange: setAddedText } : undefined,
  }
}
