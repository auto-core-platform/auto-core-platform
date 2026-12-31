import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCounterDemand, useCounterPickups } from '@/api/counter-parts'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { createCounterPartOrderAction } from '@/features/actions/counter-part-actions'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { matchesPartsDemandSearch } from '@/pages/purchase-orders/shortage-filter'
import { CounterActionButton } from './CounterActionButton'
import { CounterOrderDialog } from './CounterOrderDialog'
import { useCounterTexts } from './use-counter-texts'

function LoadError() {
  const { t } = useCounterTexts()
  return <p role="alert" className="text-sm text-destructive">{t('counterParts.loadFailed')}</p>
}

/** Customer lines without stock, next to the workshop demand; several customers go on one supplier order. With a search only its matches show. */
export function CounterDemandSection({ search = '' }: { search?: string }) {
  const { t } = useCounterTexts()
  const quantityWithUnit = useQuantityWithUnit()
  const demand = useCounterDemand()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useState(false)
  const openDialog = useCallback(() => setOpen(true), [])
  const allLines = demand.data ?? []
  const lines = allLines.filter((line) => matchesPartsDemandSearch([line.orderNumber, line.customerName, line.sku, line.name], search))
  const chosen = lines.filter((line) => selected.has(line.salesOrderItemId))
  const reason = chosen.length === 0 ? t('counterParts.selectFirst') : null

  if (demand.isError) return <LoadError />
  if (lines.length === 0) return null

  const toggle = (id: string, checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })

  return (
    <Card data-testid="counter-demand">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('counterParts.demandTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y">
          {lines.map((line) => (
            <li key={line.salesOrderItemId} className="flex items-center gap-2">
              <label
                htmlFor={`counter-select-${line.salesOrderItemId}`}
                className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
              >
                <Checkbox
                  id={`counter-select-${line.salesOrderItemId}`}
                  checked={selected.has(line.salesOrderItemId)}
                  onCheckedChange={(checked) => toggle(line.salesOrderItemId, checked === true)}
                  aria-label={t('counterParts.selectLine', { part: line.name })}
                />
              </label>
              <div className="min-w-0 py-2">
                <div className="break-words font-medium">{line.sku} · {line.name}</div>
                <div className="text-sm text-muted-foreground">
                  {quantityWithUnit(Number(line.shortageQuantity), line.unit)} · {line.customerName} ·{' '}
                  <Link to={`/sales-orders/${line.salesOrderId}`} className="inline-flex min-h-11 items-center text-primary hover:underline">{line.orderNumber}</Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-col items-start gap-1">
          <CounterActionButton
            createAction={createCounterPartOrderAction}
            variant="default"
            label={t('counterParts.orderSelected')}
            enabled={!reason}
            aria-describedby={disabledReasonDescribedBy('counter-demand-reason', reason)}
            onRun={openDialog}
          />
          <DisabledReason id="counter-demand-reason" reason={reason} />
        </div>
      </CardContent>
      <CounterOrderDialog
        lines={chosen}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          // Ticks of lines the search hides stay: they were not in the dialog.
          if (!next) setSelected(new Set(allLines.filter((line) => selected.has(line.salesOrderItemId) && !lines.includes(line)).map((line) => line.salesOrderItemId)))
        }}
      />
    </Card>
  )
}

/** Parts that wait for their customer; those past the site's pickup period are marked. */
export function CounterPickupSection() {
  const { t } = useCounterTexts()
  const access = useAccess()
  const pickups = useCounterPickups(can(access, 'sales.order.read'))
  const orders = pickups.data ?? []

  if (pickups.isError) return <LoadError />
  if (orders.length === 0) return null

  return (
    <Card data-testid="counter-pickups">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('counterParts.pickupTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {orders.map((order) => (
            <li key={order.salesOrderId} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/sales-orders/${order.salesOrderId}`}
                  className="inline-flex min-h-11 min-w-11 items-center font-medium text-primary hover:underline"
                >
                  {order.orderNumber}
                </Link>
                <span className="min-w-0 break-words">{order.customerName}</span>
                {order.overdue ? <Badge variant="destructive">{t('counterParts.overdue')}</Badge> : null}
                {order.emailSentAt ? <Badge variant="outline">{t('counterParts.informed')}</Badge> : null}
                {order.emailFailed ? <Badge variant="destructive">{t('counterParts.emailFailedShort')}</Badge> : null}
              </div>
              <div className="text-sm text-muted-foreground">
                {t('counterParts.waiting', { count: order.daysWaiting })}
                {order.storagePlace ? ` · ${order.storagePlace}` : ''}
                {order.phone ? (
                  <>
                    {' · '}
                    <a href={`tel:${order.phone}`} className="inline-flex min-h-11 items-center text-primary hover:underline">{order.phone}</a>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
