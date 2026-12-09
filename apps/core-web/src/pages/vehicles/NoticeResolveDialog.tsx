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

/** The confirm payload; null while the mandatory reason is missing. */
function buildConfirm(orderId: string | null, resolution: ResolutionFieldsValue): NoticeResolveConfirm | null {
  if (orderId !== null) return { orderId }
  if (!resolution.reason) return null
  return { orderId, reason: resolution.reason, note: resolution.note.trim() || undefined }
}

function OrderSelect({
  value,
  orders,
  onChange,
}: {
  value: string
  orders: readonly NoticeOrderChoice[]
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='space-y-2'>
      <Label htmlFor='notice-resolve-order'>{t('notices.resolveDialog.order')}</Label>
      <Select value={value} onValueChange={onChange}>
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
  )
}

function ResolveFooter({
  dismissing,
  disabled,
  onCancel,
  onConfirm,
}: {
  dismissing: boolean
  disabled: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <DialogFooter>
      <Button variant='outline' onClick={onCancel}>
        {t('notices.resolveDialog.cancel')}
      </Button>
      <Button variant={dismissing ? 'destructive' : 'default'} disabled={disabled} onClick={onConfirm}>
        {dismissing ? t('notices.resolveDialog.dismissConfirm') : t('notices.resolveDialog.confirm')}
      </Button>
    </DialogFooter>
  )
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
    const result = buildConfirm(orderId, resolution)
    if (result) onConfirm(result)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {dismissing ? t('notices.resolveDialog.dismissTitle') : t('notices.resolveDialog.title')}
          </DialogTitle>
        </DialogHeader>
        {dismissing ? null : <OrderSelect value={choice} orders={orders} onChange={setChoice} />}
        {needsReason ? <NoticeResolutionFields value={resolution} onChange={setResolution} /> : null}
        <ResolveFooter
          dismissing={dismissing}
          disabled={busy || (needsReason && !resolution.reason)}
          onCancel={() => onOpenChange(false)}
          onConfirm={confirm}
        />
      </DialogContent>
    </Dialog>
  )
}
