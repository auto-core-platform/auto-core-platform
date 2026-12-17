import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { PAUSE_REASONS, PAUSE_NOTE_MAX_LENGTH } from '../constants'
import type { PauseReason } from '../types'

type PauseTaskDialogProps = {
  open: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (reason: PauseReason, note?: string) => void
}

const REASON_BUTTON_CLASS =
  'flex min-h-[48px] items-center rounded-lg border border-border bg-card px-4 py-3 text-sm font-medium text-left transition-colors hover:bg-muted/50'

// Remounting per open/close drops a previous "Sonstiges" choice and text, also when the parent closes the dialog.
export function PauseTaskDialog(props: PauseTaskDialogProps) {
  return <PauseTaskDialogBody key={props.open ? 'open' : 'closed'} {...props} />
}

function PauseTaskDialogBody({ open, pending, onOpenChange, onConfirm }: PauseTaskDialogProps) {
  const { t } = useTranslation('workshop')
  const [otherOpen, setOtherOpen] = useState(false)
  const [note, setNote] = useState('')
  const reasonLabel = (reason: PauseReason) => t(`mechanic.taskDetail.pause.reasons.${reason}`)
  const trimmedNote = note.trim()
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const reason = otherOpen && trimmedNote.length === 0 ? t('mechanic.taskDetail.pause.confirmDisabledReason') : null

  // "Sonstiges" asks for a text: type right away instead of tapping into the field.
  useEffect(() => {
    if (otherOpen) noteRef.current?.focus()
  }, [otherOpen])

  // A tap on a reason is the deliberate choice: "Sonstiges" first asks for a short text.
  const handleSelect = (reason: PauseReason) => {
    if (reason === 'OTHER') setOtherOpen(true)
    else onConfirm(reason)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('mechanic.taskDetail.pause.title')}</AlertDialogTitle>
          {otherOpen ? null : (
            <AlertDialogDescription>{t('mechanic.taskDetail.pause.description')}</AlertDialogDescription>
          )}
        </AlertDialogHeader>

        <div className="flex flex-col gap-2 py-2">
          {PAUSE_REASONS.map((value) => (
            <button
              key={value}
              type="button"
              disabled={pending}
              aria-pressed={value === 'OTHER' ? otherOpen : undefined}
              onClick={() => handleSelect(value)}
              className={`${REASON_BUTTON_CLASS} ${value === 'OTHER' && otherOpen ? 'border-foreground' : ''}`}
            >
              {reasonLabel(value)}
            </button>
          ))}
        </div>

        {otherOpen ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="pause-note" className={REQUIRED_LABEL_CLASS}>
              {t('mechanic.taskDetail.pause.noteLabel')}
            </Label>
            <Textarea
              id="pause-note"
              ref={noteRef}
              aria-required
              value={note}
              maxLength={PAUSE_NOTE_MAX_LENGTH}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t('mechanic.taskDetail.pause.notePlaceholder')}
              data-testid="pause-note-input"
            />
          </div>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('actions.cancel')}</AlertDialogCancel>
          {otherOpen ? (
            <div className="flex flex-col items-end gap-1">
              <Button
                className="min-h-11"
                aria-describedby={disabledReasonDescribedBy('pause-confirm-reason', reason)}
                onClick={() => onConfirm('OTHER', trimmedNote)}
                disabled={pending || trimmedNote.length === 0}
              >
                {t('mechanic.taskDetail.pause.confirm')}
              </Button>
              <DisabledReason id="pause-confirm-reason" reason={reason} />
            </div>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
