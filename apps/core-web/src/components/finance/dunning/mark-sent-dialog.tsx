import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DUNNING_CHANNELS, useSendDunningNotice, type DunningChannel, type DunningNotice } from '@/api/dunning'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { getErrorMessage } from '@/lib/error-utils'
import { translateEnumWithGenericFallback } from '@/lib/i18n'

/** Records how the letter went out; only then the invoices stand at its level. */
export function MarkSentDialog({ notice, onClose }: { notice: DunningNotice; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const send = useSendDunningNotice()
  const [channel, setChannel] = useState<DunningChannel>('POST')

  const confirm = async () => {
    try {
      await send.mutateAsync({ id: notice.id, channel })
      toast.success(t('dunning.notices.sentToast', { number: notice.noticeNumber }))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.notices.sendFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dunning.notices.markSentTitle', { number: notice.noticeNumber })}</DialogTitle>
        </DialogHeader>
        <div className='space-y-1'>
          <Label htmlFor='dunning-channel'>{t('dunning.notices.channel')}</Label>
          <Select value={channel} onValueChange={(value) => setChannel(value as DunningChannel)}>
            <SelectTrigger id='dunning-channel' className='min-h-11 w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DUNNING_CHANNELS.map((value) => (
                <SelectItem key={value} value={value}>
                  {translateEnumWithGenericFallback('dunningSendChannel', value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button
            type='button'
            className='min-h-11'
            data-action-id={ENTITY_ACTION_IDS.dunningMarkSent}
            disabled={send.isPending}
            onClick={() => void confirm()}
          >
            {t('dunning.notices.markSent')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
