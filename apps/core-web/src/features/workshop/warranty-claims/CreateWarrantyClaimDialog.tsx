import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { WarrantyClaimType } from '@/api/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { TEXTAREA_CLASS_NAME, warrantyClaimTypeOptions } from './warranty-claim-form'

export type CreateWarrantyClaimValues = { type: WarrantyClaimType; complaint: string }

type CreateWarrantyClaimDialogProps = {
  open: boolean
  isSubmitting: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (values: CreateWarrantyClaimValues) => void
}

const REASON_ID = 'warranty-create-reason'

/** The draft claim exists only after "Anlegen": the page mounts this with a key per opening, so every opening starts empty. */
export function CreateWarrantyClaimDialog({ open, isSubmitting, onOpenChange, onCreate }: CreateWarrantyClaimDialogProps) {
  const { t } = useTranslation('workshop')
  const [type, setType] = useState<WarrantyClaimType>('GARANTIE')
  const [complaint, setComplaint] = useState('')

  const trimmed = complaint.trim()
  const reason = trimmed === '' ? t('warrantyClaimsPage.dialog.missingComplaint') : undefined

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (reason || isSubmitting) return
    onCreate({ type, complaint: trimmed })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit} className='space-y-4' noValidate>
          <DialogHeader>
            <DialogTitle>{t('warrantyClaimsPage.dialog.title')}</DialogTitle>
          </DialogHeader>
          <div className='space-y-1.5'>
            <Label htmlFor='warranty-create-type' className={REQUIRED_LABEL_CLASS}>
              {t('warrantyClaimsPage.dialog.type')}
            </Label>
            <Select value={type} onValueChange={(value) => setType(value as WarrantyClaimType)}>
              <SelectTrigger id='warranty-create-type' aria-required='true' aria-label={t('warrantyClaimsPage.dialog.typeAria')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {warrantyClaimTypeOptions().map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='warranty-create-complaint' className={REQUIRED_LABEL_CLASS}>
              {t('warrantyClaimsPage.dialog.complaint')}
            </Label>
            <Textarea
              id='warranty-create-complaint'
              className={TEXTAREA_CLASS_NAME}
              value={complaint}
              maxLength={4000}
              aria-required='true'
              onChange={(event) => setComplaint(event.target.value)}
              placeholder={t('warrantyClaimsPage.dialog.complaintPlaceholder')}
            />
          </div>
          <DialogFooter className='max-sm:gap-2'>
            <Button
              type='button'
              variant='outline'
              data-action-exempt='ui-state'
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
              className='max-sm:min-h-11'
            >
              {t('warrantyClaimsPage.dialog.cancel')}
            </Button>
            <Button
              type='submit'
              disabled={isSubmitting || reason !== undefined}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              className='max-sm:min-h-11'
            >
              {t('warrantyClaimsPage.dialog.save')}
            </Button>
          </DialogFooter>
          <DisabledReason id={REASON_ID} reason={reason} className='text-right' />
        </form>
      </DialogContent>
    </Dialog>
  )
}
