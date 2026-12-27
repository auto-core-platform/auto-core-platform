import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type RejectFindingDialogProps = {
  onClose: () => void
  onConfirm: (reason: string) => void
  isPending: boolean
}

/** Mounted per opening, so a reason typed for one finding never shows up for another. */
export function RejectFindingDialog({ onClose, onConfirm, isPending }: RejectFindingDialogProps) {
  const { t } = useTranslation('workshop')
  const [reason, setReason] = useState('')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent fullScreenOnPhone className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('openFindings.banner.rejectTitle')}</DialogTitle>
          <DialogDescription className='sr-only'>{t('openFindings.banner.rejectDescription')}</DialogDescription>
        </DialogHeader>
        <div className='space-y-2 py-3'>
          <Label htmlFor='finding-reject-reason'>{t('openFindings.banner.reasonLabel')}</Label>
          <Input
            id='finding-reject-reason'
            className='min-h-11'
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={isPending}
          />
        </div>
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button type='button' variant='outline' className='min-h-11' onClick={onClose} disabled={isPending}>
            {t('openFindings.banner.cancel')}
          </Button>
          <Button
            type='button'
            variant='destructive'
            className='min-h-11'
            onClick={() => onConfirm(reason)}
            disabled={isPending}
            data-testid='finding-reject-confirm'
          >
            {t('openFindings.banner.rejectConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
