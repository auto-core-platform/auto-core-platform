import { useState } from 'react'
import { getErrorMessage } from '@/lib/error-utils'
import { toast } from 'sonner'
import { useCreateCounterOrder, type CounterDemandLine } from '@/api/counter-parts'
import { useVendors } from '@/api/vendors'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseEuroInput } from '@/lib/euro-input'
import { useCounterTexts } from './use-counter-texts'

/** Empty keeps the price open; anything unreadable is refused. */
function readCost(raw: string): number | undefined | null {
  if (!raw.trim()) return undefined
  return parseEuroInput(raw)
}

function OrderForm({ lines, onDone }: { lines: CounterDemandLine[]; onDone: () => void }) {
  const { t } = useCounterTexts()
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const createOrder = useCreateCounterOrder()
  const [vendorId, setVendorId] = useState('')
  const [costs, setCosts] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.salesOrderItemId, line.suggestedUnitCost?.replace('.', ',') ?? ''])),
  )
  const invalidCost = lines.some((line) => readCost(costs[line.salesOrderItemId] ?? '') === null)
  const reason = !vendorId ? t('counterParts.chooseVendor') : invalidCost ? t('counterParts.invalidCost') : null

  const submit = () => {
    createOrder.mutate(
      {
        vendorId,
        lines: lines.map((line) => ({
          salesOrderItemId: line.salesOrderItemId,
          unitCost: readCost(costs[line.salesOrderItemId] ?? '') ?? undefined,
        })),
      },
      {
        onSuccess: (order) => {
          toast.success(t('counterParts.created', { number: order.orderNumber }))
          onDone()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('counterParts.saveFailed'))),
      },
    )
  }

  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="counter-vendor" className={REQUIRED_LABEL_CLASS}>{t('counterParts.vendor')}</Label>
        <Select value={vendorId} onValueChange={setVendorId}>
          <SelectTrigger id="counter-vendor" aria-required className="min-h-11">
            <SelectValue placeholder={t('counterParts.vendorPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {(vendors.data?.data ?? [])
              .filter((vendor) => vendor.is_active !== false)
              .map((vendor) => (
                <SelectItem key={vendor.id} value={vendor.id}>{vendor.name}</SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      <ul className="space-y-3">
        {lines.map((line) => (
          <li key={line.salesOrderItemId} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3">
            <div className="min-w-0">
              <div className="break-words font-medium">{line.sku} · {line.name}</div>
              <div className="text-xs text-muted-foreground">
                {t('counterParts.quantity', { quantity: line.shortageQuantity, unit: line.unit })} · {line.orderNumber} · {line.customerName}
              </div>
            </div>
            <Input
              inputMode="decimal"
              className="min-h-11 text-right"
              aria-label={t('counterParts.unitCostFor', { part: line.name })}
              placeholder={t('counterParts.unitCost')}
              value={costs[line.salesOrderItemId] ?? ''}
              onChange={(event) => setCosts((previous) => ({ ...previous, [line.salesOrderItemId]: event.target.value }))}
            />
          </li>
        ))}
      </ul>
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onDone}>{t('counterParts.cancel')}</Button>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <Button
            type="button"
            className="min-h-11"
            disabled={Boolean(reason) || createOrder.isPending}
            aria-describedby={disabledReasonDescribedBy('counter-order-reason', reason)}
            onClick={submit}
          >
            {t('counterParts.create')}
          </Button>
          <DisabledReason id="counter-order-reason" reason={reason} />
        </div>
      </DialogFooter>
    </>
  )
}

/** One supplier order for the chosen customer lines; the parts come from the sales orders, nothing is typed again. */
export function CounterOrderDialog({ lines, open, onOpenChange }: {
  lines: CounterDemandLine[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useCounterTexts()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('counterParts.dialogTitle')}</DialogTitle>
        </DialogHeader>
        {open ? <OrderForm lines={lines} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}
