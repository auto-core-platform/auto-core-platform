import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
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
          <AlertDialogDescription>{t('mechanic.taskDetail.pause.description')}</AlertDialogDescription>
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
          <Textarea
            value={note}
            maxLength={PAUSE_NOTE_MAX_LENGTH}
            onChange={(event) => setNote(event.target.value)}
            aria-label={t('mechanic.taskDetail.pause.noteLabel')}
            placeholder={t('mechanic.taskDetail.pause.notePlaceholder')}
            data-testid="pause-note-input"
          />
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('actions.cancel')}</AlertDialogCancel>
          {otherOpen ? (
            <Button
              className="min-h-11"
              onClick={() => onConfirm('OTHER', trimmedNote)}
              disabled={pending || trimmedNote.length === 0}
            >
              {t('mechanic.taskDetail.pause.confirm')}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
