import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRejectCreditNoteRequest, type CreditNoteRequest } from '@/api/credit-note-requests'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'

/** Mounted per request, so the reason starts empty each time. */
export function CreditNoteRequestRejectDialog({
  request,
  onClose,
}: {
  request: CreditNoteRequest
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const [reason, setReason] = useState('')
  const mutation = useRejectCreditNoteRequest()
  const missing = reason.trim() ? null : t('creditNotes.requests.rejectDialog.reasonMissing')

  const submit = async () => {
    try {
      await mutation.mutateAsync({ requestId: request.id, reason: reason.trim() })
      toast.success(t('creditNotes.requests.rejectDialog.done'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.requests.rejectDialog.failed')))
    }
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={PHONE_TOUCH_CONTROLS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('creditNotes.requests.rejectDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="credit-request-reject-reason" className={REQUIRED_LABEL_CLASS}>
            {t('columns.reason')}
          </Label>
          <Input
            id="credit-request-reject-reason"
            value={reason}
            maxLength={1000}
            aria-required
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <div className="flex flex-col gap-1">
            <Button
              variant="destructive"
              disabled={Boolean(missing) || mutation.isPending}
              aria-describedby={disabledReasonDescribedBy('credit-request-reject-missing', missing)}
              onClick={() => void submit()}
            >
              {t('creditNotes.requests.reject')}
            </Button>
            <DisabledReason id="credit-request-reject-missing" reason={missing} className="text-center" />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
