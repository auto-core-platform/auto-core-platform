import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

const REASON_ID = 'warranty-portal-submit-reason'

type PortalSubmitDialogProps = {
  open: boolean
  initialNumber: string
  isSubmitting: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (number: string) => void
}

/** "Submitted in the portal?" with the number the manufacturer gave the claim. */
export function PortalSubmitDialog({ open, initialNumber, isSubmitting, onOpenChange, onConfirm }: PortalSubmitDialogProps) {
  const { t } = useTranslation('workshop')
  const [number, setNumber] = useState(initialNumber)
  const reason = number.trim() ? undefined : t('warranty.brand.numberMissing')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('warranty.brand.submitTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="warranty-portal-number" className={REQUIRED_LABEL_CLASS}>
            {t('warranty.brand.number')}
          </Label>
          <Input
            id="warranty-portal-number"
            className="min-h-11"
            aria-required
            maxLength={120}
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        <DialogFooter className="flex-col items-stretch gap-1.5 sm:flex-col">
          <Button
            type="button"
            className="min-h-11"
            disabled={Boolean(reason) || isSubmitting}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            onClick={() => onConfirm(number.trim())}
          >
            {t('warranty.brand.confirmSubmitted')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
