import { useState } from 'react'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { useTranslation } from 'react-i18next'

import { BOOKING_REQUEST_REJECT_REASONS, type BookingRequestRejectReason } from '@/api/online-booking'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

export const REJECT_NOTE_MAX_LENGTH = 300

export type RejectDraft = { reason: BookingRequestRejectReason | null; note: string }

export const EMPTY_REJECT_DRAFT: RejectDraft = { reason: null, note: '' }

/** Which request is being rejected and the dialog's inputs; opening always starts with an empty draft. */
export function useRejectDraft() {
  const [rejectId, setRejectId] = useState<string | null>(null)
  const [draft, setDraft] = useState<RejectDraft>(EMPTY_REJECT_DRAFT)
  const open = (id: string) => {
    setDraft(EMPTY_REJECT_DRAFT)
    setRejectId(id)
  }
  return { rejectId, draft, setDraft, open, close: () => setRejectId(null) }
}

/** The reject button stays locked until a reason is chosen; "Other" also needs a note (AUT-1888). */
export function canSubmitReject(draft: RejectDraft): boolean {
  if (draft.reason === null) return false
  return draft.reason !== 'OTHER' || draft.note.trim() !== ''
}

export function rejectPayload(draft: RejectDraft): { reason: BookingRequestRejectReason; note?: string } | null {
  if (draft.reason === null) return null
  return { reason: draft.reason, note: draft.note.trim() || undefined }
}

function RejectPreview({ draft }: { draft: RejectDraft }) {
  const { t } = useTranslation('workshop')
  const note = draft.note.trim()
  if (draft.reason === null) return null
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm" data-testid="booking-reject-preview">
      <p className="font-medium">{t('bookingRequests.previewTitle')}</p>
      <p>{t(`bookingRequests.previewReasons.${draft.reason}`)}</p>
      {note !== '' && <p className="whitespace-pre-line break-words">{note}</p>}
      <p className="text-muted-foreground">{t('bookingRequests.previewContact')}</p>
    </div>
  )
}

type Props = {
  open: boolean
  label: string
  pending: boolean
  draft: RejectDraft
  onDraft: (draft: RejectDraft) => void
  onCancel: () => void
  onConfirm: () => void
}

export function BookingRejectDialog({ open, label, pending, draft, onDraft, onCancel, onConfirm }: Props) {
  const { t } = useTranslation('workshop')
  const needsNote = draft.reason === 'OTHER'
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onCancel())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('bookingRequests.rejectTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{label}</DialogDescription>
          <p aria-hidden="true" className="text-sm font-medium">
            {label}
          </p>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="booking-request-reason" className={REQUIRED_LABEL_CLASS}>
            {t('bookingRequests.reason')}
          </Label>
          <Select
            value={draft.reason ?? ''}
            onValueChange={(value) => onDraft({ ...draft, reason: value as BookingRequestRejectReason })}
          >
            <SelectTrigger id="booking-request-reason" className="max-md:min-h-11" aria-required data-dialog-autofocus>
              <SelectValue placeholder={t('bookingRequests.reasonPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {BOOKING_REQUEST_REJECT_REASONS.map((value) => (
                <SelectItem key={value} value={value} className="max-md:min-h-11">
                  {t(`bookingRequests.reasons.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="booking-request-note">
            {needsNote ? t('bookingRequests.noteRequired') : t('bookingRequests.noteOptional')}
          </Label>
          <Textarea
            id="booking-request-note"
            value={draft.note}
            maxLength={REJECT_NOTE_MAX_LENGTH}
            aria-required={needsNote}
            onChange={(event) => onDraft({ ...draft, note: event.target.value })}
          />
          <p className="text-xs text-muted-foreground">{draft.note.length}/{REJECT_NOTE_MAX_LENGTH}</p>
        </div>
        <RejectPreview draft={draft} />
        <DialogFooter className="gap-2">
          <Button variant="outline" className="max-md:min-h-11" onClick={onCancel}>
            {t('bookingRequests.cancel')}
          </Button>
          <Button
            variant="destructive"
            className="max-md:min-h-11"
            disabled={pending || !canSubmitReject(draft)}
            onClick={onConfirm}
          >
            {t('bookingRequests.rejectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
