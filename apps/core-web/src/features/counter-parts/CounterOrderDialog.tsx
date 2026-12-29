import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { getErrorMessage } from '@/lib/error-utils'
import { toast } from 'sonner'
import { useCreateCounterOrder, type CounterDemandLine } from '@/api/counter-parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { ShortageVendorPicker } from '@/pages/purchase-orders/ShortageVendorPicker'
import { hasTooManyPriceDecimals, parseUnitPrice } from '@/lib/unit-price'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { cn } from '@/lib/utils'
import { useCounterVendor } from './use-counter-vendor'
import { useCounterTexts } from './use-counter-texts'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { OtherBrandDialog } from '@/features/vendor-brand/OtherBrandDialog'
import { useOtherBrandConfirm } from '@/features/vendor-brand/use-other-brand-confirm'

/** Empty keeps the price open; anything unreadable is refused. */
function readCost(raw: string): number | undefined | null {
  if (!raw.trim()) return undefined
  return parseUnitPrice(raw)
}

function OrderForm({ lines, onDone }: { lines: CounterDemandLine[]; onDone: () => void }) {
  const { t: tCommon } = useTranslation('common')
  const { t } = useCounterTexts()
  const quantityWithUnit = useQuantityWithUnit()
  const supplier = useCounterVendor(lines)
  const createOrder = useCreateCounterOrder()
  const otherBrand = useOtherBrandConfirm()
  const [showCosts, setShowCosts] = useState(false)
  const [typedCosts, setTypedCosts] = useState<Record<string, string>>({})
  // Read on every render: a line can still arrive while the dialog is open, and its hidden price must not get lost.
  const costOf = (line: CounterDemandLine) => typedCosts[line.salesOrderItemId] ?? line.suggestedUnitCost?.replace('.', ',') ?? ''
  const invalidCost = lines.some((line) => readCost(costOf(line)) === null)
  // A price that cannot be read has to be corrected, so it cannot stay hidden.
  const costsShown = showCosts || invalidCost
  const vendorId = supplier.vendor?.id
  const tooPrecise = lines.some((line) => hasTooManyPriceDecimals(costOf(line)))
  const costReason = tooPrecise ? tCommon('inputErrors.unitPriceDecimals') : t('counterParts.invalidCost')
  const reason = !vendorId ? t('counterParts.chooseVendor') : invalidCost ? costReason : null

  const submit = (confirmOtherBrands?: boolean) => {
    if (!vendorId) return
    createOrder.mutate(
      {
        vendorId,
        confirmOtherBrands,
        lines: lines.map((line) => ({
          salesOrderItemId: line.salesOrderItemId,
          unitCost: readCost(costOf(line)) ?? undefined,
        })),
      },
      {
        onSuccess: (order) => {
          toast.success(t('counterParts.created', { number: order.orderNumber }))
          onDone()
        },
        onError: (error) => {
          if (!otherBrand.ask(error, () => submit(true))) toast.error(getErrorMessage(error, t('counterParts.saveFailed')))
        },
      },
    )
  }

  return (
    <div className="space-y-4">
      <ShortageVendorPicker supplier={supplier} id="counter-vendor" required />
      <ul className="space-y-3">
        {lines.map((line) => (
          <li key={line.salesOrderItemId} className={cn('grid items-center gap-3', costsShown && 'grid-cols-[minmax(0,1fr)_7rem]')}>
            <div className="min-w-0">
              <div className="break-words font-medium">{line.sku} · {line.name}</div>
              <div className="text-xs text-muted-foreground">
                {quantityWithUnit(Number(line.shortageQuantity), line.unit)} · {line.orderNumber} · {line.customerName}
              </div>
            </div>
            {costsShown ? <Input
              inputMode="decimal"
              className="min-h-11 text-right"
              aria-label={t('counterParts.unitCostFor', { part: line.name })}
              placeholder={t('counterParts.unitCost')}
              aria-invalid={readCost(costOf(line)) === null || undefined}
              value={costOf(line)}
              onChange={(event) => setTypedCosts((previous) => ({ ...previous, [line.salesOrderItemId]: event.target.value }))}
            /> : null}
          </li>
        ))}
      </ul>
      {/* The customer may see the screen: cost prices only on request (AUT-4741). */}
      {costsShown ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 text-muted-foreground"
          data-action-exempt="ui-state"
          onClick={() => setShowCosts(true)}
        >
          {t('counterParts.showCosts')}
        </Button>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onDone}>{t('counterParts.cancel')}</Button>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <Button
            type="button"
            className="min-h-11"
            disabled={Boolean(reason) || createOrder.isPending}
            aria-describedby={disabledReasonDescribedBy('counter-order-reason', reason)}
            onClick={() => submit()}
          >
            {t('counterParts.create')}
          </Button>
          <DisabledReason id="counter-order-reason" reason={reason} />
        </div>
      </DialogFooter>
      <OtherBrandDialog brand={otherBrand} actionId={ENTITY_ACTION_IDS.purchaseOrderCreate} />
    </div>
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
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        onOpenAutoFocus={(event) => {
          // While the suppliers load their field is disabled; focus must not fall on "show cost prices" instead.
          event.preventDefault()
          const dialog = event.currentTarget as HTMLElement
          const vendor = dialog.querySelector<HTMLButtonElement>('#counter-vendor')
          ;(vendor && !vendor.disabled ? vendor : dialog).focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('counterParts.dialogTitle')}</DialogTitle>
        </DialogHeader>
        {open ? <OrderForm lines={lines} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}
