import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResolveVehicleNoticeDto } from '@/api/vehicle-notices'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { NoticeResolutionFields, type ResolutionFieldsValue } from './NoticeResolutionFields'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const NO_ORDER = '__none'

export type NoticeResolveConfirm = {
  orderId: string | null
  reason?: NonNullable<ResolveVehicleNoticeDto['resolution_reason']>
  note?: string
}

export type NoticeOrderChoice = {
  id: string
  order_number?: string | null
  status: string
}

type NoticeResolveDialogProps = {
  open: boolean
  /** DONE picks the order; DISMISSED never links one. Without an order a reason is mandatory. */
  status: 'DONE' | 'DISMISSED'
  /** The workshop order the notice is planned on; it is pre-selected. */
  plannedOrderId: string | null
  orders: readonly NoticeOrderChoice[]
  busy: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (result: NoticeResolveConfirm) => void
}

/** Dialog for "Erledigt" or "Verwerfen" on a campaign or recall: order or, without one, a reason (AUT-1795). */
export function NoticeResolveDialog({
  open,
  status,
  plannedOrderId,
  orders,
  busy,
  onOpenChange,
  onConfirm,
}: NoticeResolveDialogProps) {
  const { t } = useTranslation('vehicles')
  const [choice, setChoice] = useState(plannedOrderId ?? NO_ORDER)
  const [resolution, setResolution] = useState<ResolutionFieldsValue>({
    reason: '',
    note: '',
  })
  const dismissing = status === 'DISMISSED'
  const orderId = dismissing || choice === NO_ORDER ? null : choice
  const needsReason = orderId === null
  const confirm = () => {
    if (!needsReason) return onConfirm({ orderId })
    if (!resolution.reason) return
    onConfirm({
      orderId,
      reason: resolution.reason,
      note: resolution.note.trim() || undefined,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {dismissing ? t('notices.resolveDialog.dismissTitle') : t('notices.resolveDialog.title')}
          </DialogTitle>
        </DialogHeader>
        {dismissing ? null : (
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
        )}
        {needsReason ? <NoticeResolutionFields value={resolution} onChange={setResolution} /> : null}
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('notices.resolveDialog.cancel')}
          </Button>
          <Button
            variant={dismissing ? 'destructive' : 'default'}
            disabled={busy || (needsReason && !resolution.reason)}
            onClick={confirm}
          >
            {dismissing ? t('notices.resolveDialog.dismissConfirm') : t('notices.resolveDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
