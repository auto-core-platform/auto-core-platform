import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreatePO } from '@/api/purchase-orders'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { OtherBrandDialog } from '@/features/vendor-brand/OtherBrandDialog'
import { useOtherBrandConfirm } from '@/features/vendor-brand/use-other-brand-confirm'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { checkQuantity } from './quantity-input'
import type { RefillLine } from './refill-lines'
import { suggestedCost, type VendorChoice } from './shortage-groups'
import { ShortageVendorPicker } from './ShortageVendorPicker'
import { useCardOrderPalette, type RegisterShortageOrder } from './use-shortage-reserve'
import { useShortageVendor } from './use-shortage-vendor'
import type { RefillSelection } from './use-refill-selection'

function RefillRow({ line, vendorId, selection }: { line: RefillLine; vendorId: string; selection: RefillSelection }) {
  const { t } = useTranslation('finance')
  const formatQuantity = useQuantityWithUnit()
  const label = `${line.sku} ${line.name}`
  const id = `refill-quantity-${line.catalogItemId}`
  const selected = selection.isSelected(line)
  const invalid = selected && checkQuantity(selection.quantityOf(line), line.unit).value === null
  const cost = suggestedCost(line, vendorId)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-2 first:border-t-0" data-testid="refill-row">
      <div className="flex min-h-11 min-w-11 items-center justify-center">
        <Checkbox checked={selected} className="max-sm:h-11 max-sm:w-11" onCheckedChange={() => selection.toggle(line)} aria-label={t('shortages.selectLine', { item: label })} />
      </div>
      <div className="min-w-0 flex-1 basis-48">
        <Link to={`/inventory/${line.catalogItemId}/ledger`} className="font-medium break-words hover:underline">
          {label}
        </Link>
        <div className="text-sm text-muted-foreground">
          {t('shortages.refill.stock', { available: formatQuantity(line.available, line.unit), onOrder: formatQuantity(line.onOrder, line.unit), min: formatQuantity(line.minStock, line.unit) })}
        </div>
        <div className="text-sm text-muted-foreground">
          {cost ? t('shortages.refill.cost', { price: formatCurrency(Number(cost)) }) : t('shortages.refill.costMissing')}
        </div>
      </div>
      <div className="grid gap-1">
        <Label htmlFor={id}>{t('shortages.refill.quantity')}</Label>
        <Input
          id={id}
          className="w-24 max-sm:min-h-11"
          inputMode="decimal"
          value={selection.quantityOf(line)}
          aria-label={t('shortages.refill.quantityLine', { item: label })}
          aria-invalid={invalid || undefined}
          onChange={(event) => selection.setQuantity(line, event.target.value)}
        />
      </div>
    </li>
  )
}

type CardProps = {
  cardId: string
  title: string
  lines: RefillLine[]
  vendor: VendorChoice | null
  selection: RefillSelection
  onOrderReady: RegisterShortageOrder
}

/** One order for the selected parts of a vendor. */
function useRefillOrder({ lines, vendor, selection }: CardProps) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const create = useCreatePO()
  const otherBrand = useOtherBrandConfirm()
  const selected = lines.filter(selection.isSelected)
  const supplier = useShortageVendor(selected, vendor, (picked) => selection.moveToVendor(selected.length > 0 ? selected : lines, picked))
  const vendorId = supplier.vendor?.id ?? ''
  const parsed = selected.map((line) => ({ line, quantity: checkQuantity(selection.quantityOf(line), line.unit).value }))
  const reason = !vendorId
    ? t('shortages.reason.vendor')
    : parsed.length === 0
      ? t('shortages.reason.lines')
      : parsed.some((entry) => entry.quantity === null)
        ? t('shortages.refill.quantityReason')
        : null

  const submit = (confirmOtherBrands?: boolean) => {
    if (reason) return
    const items = parsed.map(({ line, quantity }) => {
      const cost = suggestedCost(line, vendorId)
      return { catalogItemId: line.catalogItemId, quantity: quantity ?? 0, ...(cost ? { unitCost: Number(cost) } : {}) }
    })
    create.mutate(
      { vendorId, items, ...(confirmOtherBrands ? { confirmOtherBrands } : {}) },
      {
        onSuccess: (order: { id: string; order_number: string }) => {
          toast.success(t('shortages.ordered', { orderNumber: order.order_number }))
          void navigate(`/purchase-orders/${order.id}`)
        },
        onError: (error) => {
          if (otherBrand.ask(error, () => submit(true))) return
          toast.error(getErrorMessage(error, t('shortages.orderFailed')))
        },
      },
    )
  }

  return { supplier, reason, submit, otherBrand, isPending: create.isPending }
}

export function RefillGroupCard(props: CardProps) {
  const { cardId, title, lines, selection } = props
  const { t } = useTranslation('finance')
  const state = useRefillOrder(props)
  useCardOrderPalette(props.onOrderReady, cardId, `${t('shortages.order')}: ${title}`, !state.reason && !state.isPending, () => state.submit())
  return (
    <Card data-testid="refill-group">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul>
          {lines.map((line) => (
            <RefillRow key={line.catalogItemId} line={line} vendorId={state.supplier.vendor?.id ?? ''} selection={selection} />
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <ShortageVendorPicker supplier={state.supplier} id={cardId} />
          <div className="grid gap-1 max-sm:w-full">
            <SubmitButtonPending
              pending={state.isPending}
              label={t('shortages.order')}
              onClick={() => state.submit()}
              disabled={Boolean(state.reason)}
              describedBy={disabledReasonDescribedBy(`${cardId}-reason`, state.reason)}
              className="max-sm:min-h-11 max-sm:w-full"
            />
            <DisabledReason id={`${cardId}-reason`} reason={state.reason} />
          </div>
        </div>
        <OtherBrandDialog brand={state.otherBrand} actionId={ENTITY_ACTION_IDS.purchaseOrderCreate} />
      </CardContent>
    </Card>
  )
}
