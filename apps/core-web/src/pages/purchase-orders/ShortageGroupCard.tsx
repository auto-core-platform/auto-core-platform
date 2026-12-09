import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RequisitionOrderError, useOrderShortages } from '@/api/parts-requisitions'
import type { PartsRequisition, PartsShortage, Vendor } from '@/api/types'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate, formatQuantity } from '@/lib/format'
import { isOrderable, parseUnitCost, type ShortageGroup } from './shortage-groups'

function JobSummary({ shortage }: { shortage: PartsShortage }) {
  const { t } = useTranslation('finance')
  return (
    <div className="min-w-0 text-sm text-muted-foreground">
      <Link to={`/workshop/orders/${shortage.workshopOrderId}`} className="font-medium text-foreground hover:underline">
        {shortage.workshopOrderNumber}
      </Link>
      {' · '}
      {shortage.plate ?? t('shortages.noPlate')}
      {shortage.scheduledStartAt ? ` · ${t('shortages.appointment', { date: formatDate(shortage.scheduledStartAt) })}` : ''}
    </div>
  )
}

function ShortageRow({
  shortage,
  selected,
  locked,
  unitCost,
  onToggle,
  onUnitCost,
}: {
  shortage: PartsShortage
  selected: boolean
  /** A raised requisition is waiting for its order: the selection must not change. */
  locked: boolean
  unitCost: string
  onToggle: () => void
  onUnitCost: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  const orderable = isOrderable(shortage)
  const label = `${shortage.itemNo} ${shortage.description}`
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-2 first:border-t-0" data-testid="shortage-row">
      <div className="flex min-h-11 min-w-11 items-center justify-center">
        <Checkbox
          checked={orderable && selected}
          disabled={!orderable || locked}
          className="max-sm:h-11 max-sm:w-11"
          onCheckedChange={onToggle}
          aria-label={t('shortages.selectLine', { item: label })}
        />
      </div>
      <div className="min-w-0 flex-1 basis-48">
        <div className="font-medium break-words">{label}</div>
        <JobSummary shortage={shortage} />
        {orderable ? null : (
          <div className="text-sm text-warning">
            {shortage.catalogItemId ? t('shortages.noBrand') : t('shortages.noCatalogItem')}
          </div>
        )}
      </div>
      <div className="text-sm tabular-nums">
        {t('shortages.missing', { quantity: formatQuantity(Number(shortage.shortageQuantity)) })}
      </div>
      {orderable ? (
        <div className="flex items-center gap-2">
          <Label htmlFor={`cost-${shortage.workshopTaskLineItemId}`} className="text-sm">
            {t('columns.unitCost')}
          </Label>
          <Input
            id={`cost-${shortage.workshopTaskLineItemId}`}
            inputMode="decimal"
            className="w-24 text-right max-sm:min-h-11"
            value={unitCost}
            disabled={locked}
            onChange={(event) => onUnitCost(event.target.value)}
          />
        </div>
      ) : null}
    </li>
  )
}

function VendorPicker({
  vendors,
  loaded,
  value,
  onChange,
  id,
}: {
  vendors: Vendor[]
  loaded: boolean
  value: string
  onChange: (id: string) => void
  id: string
}) {
  const { t } = useTranslation('finance')
  if (!loaded) return null
  if (vendors.length === 0) return <p className="text-sm text-destructive">{t('shortages.noVendors')}</p>
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{t('columns.vendor')}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full sm:w-64 max-sm:min-h-11">
          <SelectValue placeholder={t('shortages.vendorPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {vendors.map((vendor) => (
            <SelectItem key={vendor.id} value={vendor.id}>
              {vendor.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function useGroupOrder(group: ShortageGroup) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const order = useOrderShortages()
  const orderable = group.shortages.filter(isOrderable)
  const [deselected, setDeselected] = useState<Set<string>>(new Set())
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [vendorId, setVendorId] = useState('')
  const [pendingRequisition, setPendingRequisition] = useState<PartsRequisition | undefined>()

  const costOf = (shortage: PartsShortage) => costs[shortage.workshopTaskLineItemId] ?? shortage.suggestedUnitCost ?? ''
  const selected = orderable.filter((shortage) => !deselected.has(shortage.workshopTaskLineItemId))
  const parsed = selected.map((shortage) => ({ shortage, unitCost: parseUnitCost(costOf(shortage)) }))
  const ready = Boolean(vendorId) && parsed.length > 0 && parsed.every((line) => line.unitCost !== null)

  const submit = () => {
    if (!ready || group.brandId === null) return
    const lines = parsed.map(({ shortage, unitCost }) => ({ shortage, unitCost: unitCost ?? 0 }))
    order.mutate(
      { vehicleMakeBrandId: group.brandId, vendorId, lines, requisition: pendingRequisition },
      {
        onSuccess: (purchaseOrder) => {
          toast.success(t('shortages.ordered', { orderNumber: purchaseOrder.order_number }))
          void navigate(`/purchase-orders/${purchaseOrder.id}`)
        },
        onError: (error) => {
          if (error instanceof RequisitionOrderError) setPendingRequisition(error.requisition)
          toast.error(getErrorMessage(error, t('shortages.orderFailed')))
        },
      },
    )
  }

  return {
    vendorId,
    setVendorId,
    locked: pendingRequisition !== undefined,
    ready,
    submit,
    isPending: order.isPending,
    isSelected: (shortage: PartsShortage) => !deselected.has(shortage.workshopTaskLineItemId),
    costOf,
    setCost: (shortage: PartsShortage, value: string) =>
      setCosts((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: value })),
    toggle: (shortage: PartsShortage) =>
      setDeselected((previous) => {
        const next = new Set(previous)
        if (!next.delete(shortage.workshopTaskLineItemId)) next.add(shortage.workshopTaskLineItemId)
        return next
      }),
  }
}

export function ShortageGroupCard({
  group,
  vendors,
  vendorsLoaded,
}: {
  group: ShortageGroup
  vendors: Vendor[]
  vendorsLoaded: boolean
}) {
  const { t } = useTranslation('finance')
  const state = useGroupOrder(group)
  const brandVendors = vendors.filter((vendor) => (vendor.supportedBrands ?? []).some((brand) => brand.id === group.brandId))
  const groupId = `shortage-${group.brandId ?? 'none'}-${group.make}`
  return (
    <Card data-testid="shortage-group">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{group.make}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul>
          {group.shortages.map((shortage) => (
            <ShortageRow
              key={shortage.workshopTaskLineItemId}
              shortage={shortage}
              selected={state.isSelected(shortage)}
              locked={state.locked}
              unitCost={state.costOf(shortage)}
              onToggle={() => state.toggle(shortage)}
              onUnitCost={(value) => state.setCost(shortage, value)}
            />
          ))}
        </ul>
        {group.brandId === null ? null : (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <VendorPicker vendors={brandVendors} loaded={vendorsLoaded} value={state.vendorId} onChange={state.setVendorId} id={groupId} />
            <SubmitButtonPending
              pending={state.isPending}
              label={t('shortages.order')}
              onClick={state.submit}
              disabled={!state.ready}
              className="max-sm:min-h-11 max-sm:w-full"
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
