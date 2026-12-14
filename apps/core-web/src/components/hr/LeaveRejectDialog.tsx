import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

type LeaveRejectDialogProps = {
  /** "Max Muster, 09.12.–11.12." */
  summary: string
  pending: boolean
  onConfirm: (reason: string) => void
  onClose: () => void
}

/** Reject an open leave request; the reason is required and shown to the employee. */
export function LeaveRejectDialog({ summary, pending, onConfirm, onClose }: LeaveRejectDialogProps) {
  const { t } = useTranslation('hr')
  const [reason, setReason] = useState('')
  const trimmed = reason.trim()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('leave.pending.rejectTitle')}</DialogTitle>
          <DialogDescription className='sr-only'>{summary}</DialogDescription>
          <p className='text-sm text-muted-foreground'>{summary}</p>
        </DialogHeader>
        <div className='space-y-2'>
          <Label htmlFor='leave-reject-reason'>{t('leave.pending.rejectReasonLabel')}</Label>
          <Textarea
            id='leave-reject-reason'
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('leave.pending.rejectReasonPlaceholder')}
          />
        </div>
        <DialogFooter className='max-sm:[&_button]:min-h-11'>
          <Button type='button' variant='outline' onClick={onClose}>{t('leave.pending.rejectBack')}</Button>
          <Button type='button' variant='destructive' disabled={!trimmed || pending} onClick={() => onConfirm(trimmed)}>
            {t('leave.pending.reject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
