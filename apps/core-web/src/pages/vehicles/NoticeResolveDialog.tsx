import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const NO_ORDER = '__none'

export type NoticeOrderChoice = { id: string; order_number?: string | null; status: string }

type NoticeResolveDialogProps = {
  open: boolean
  /** The workshop order the notice is planned on; it is pre-selected. */
  plannedOrderId: string | null
  orders: readonly NoticeOrderChoice[]
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (workshopOrderId: string | undefined) => void
}

/** Short dialog for "Erledigt" on a campaign or recall: the order that did the work is optional. */
export function NoticeResolveDialog({
  open,
  plannedOrderId,
  orders,
  busy,
  onOpenChange,
  onConfirm,
}: NoticeResolveDialogProps) {
  const { t } = useTranslation('vehicles')
  const [choice, setChoice] = useState(plannedOrderId ?? NO_ORDER)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('notices.resolveDialog.title')}</DialogTitle>
          <DialogDescription>{t('notices.resolveDialog.description')}</DialogDescription>
        </DialogHeader>
        <div className='space-y-2'>
          <Label htmlFor='notice-resolve-order'>{t('notices.resolveDialog.order')}</Label>
          <Select value={choice} onValueChange={setChoice}>
            <SelectTrigger id='notice-resolve-order' className='min-h-11'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_ORDER}>{t('notices.resolveDialog.noOrder')}</SelectItem>
              {orders.map((order) => (
                <SelectItem key={order.id} value={order.id}>
                  {order.order_number ?? order.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('notices.resolveDialog.cancel')}
          </Button>
          <Button disabled={busy} onClick={() => onConfirm(choice === NO_ORDER ? undefined : choice)}>
            {t('notices.resolveDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
