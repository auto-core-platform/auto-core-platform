import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  DUNNING_BLOCK_REASONS,
  useSaveDunningBlock,
  type DunningBlockReason,
  type DunningSubject,
} from '@/api/dunning'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'

export function BlockDialog({ subject, onClose }: { subject: DunningSubject; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const save = useSaveDunningBlock(subject)
  const [reason, setReason] = useState<DunningBlockReason>('COMPLAINT')
  const [until, setUntil] = useState('')
  const [invalid, setInvalid] = useState(false)

  const confirm = async () => {
    try {
      await save.mutateAsync({ reason, blockUntil: until || null })
      toast.success(t('dunning.block.saved'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.block.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dunning.block.set')}</DialogTitle>
        </DialogHeader>
        <div className='space-y-3'>
          <div className='space-y-1'>
            <Label htmlFor='dunning-block-reason'>{t('dunning.block.reason')}</Label>
            <Select value={reason} onValueChange={(value) => setReason(value as DunningBlockReason)}>
              <SelectTrigger id='dunning-block-reason' className='min-h-11 w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DUNNING_BLOCK_REASONS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`dunning.block.reasons.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1'>
            <Label htmlFor='dunning-block-until'>{t('dunning.block.until')}</Label>
            <DateField id='dunning-block-until' value={until} onChange={setUntil} onInvalidChange={setInvalid} />
          </div>
        </div>
        <DialogFooter>
          <Button
            type='button'
            className='min-h-11'
            data-action-id={ENTITY_ACTION_IDS.dunningSetBlock}
            disabled={save.isPending || invalid}
            onClick={() => void confirm()}
          >
            {t('dunning.block.set')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
