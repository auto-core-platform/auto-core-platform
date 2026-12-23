import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { useOrderShortages } from '@/api/parts-requisitions'
import type { PartsShortage, Vendor } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { WorkshopPartRequestAssignDialog } from '@/features/workshop/components/WorkshopPartRequestAssignDialog'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate, formatQuantity } from '@/lib/format'
import { alreadyOrderedLines, type AlreadyOrderedLine } from './already-ordered'
import { ShortageSources } from './ShortageSources'
import { ShortageReserveButton, ShortageStockLine } from './ShortageStockLine'
import type { StartShortageTransfer } from './use-shortage-transfer'
import { articleBrandIds, blockingShortages, isCoveredByStock, isCoveredByTransfer, isOrderable, parseUnitCost, shortageGroupKey, vendorsForBrands, type ShortageGroup } from './shortage-groups'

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
  unitCost,
  onToggle,
  onUnitCost,
  onTransfer,
}: {
  onTransfer: StartShortageTransfer
  shortage: PartsShortage
  selected: boolean
  unitCost: string
  onToggle: () => void
  onUnitCost: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  const orderable = isOrderable(shortage)
  const [assigning, setAssigning] = useState(false)
  const label = `${shortage.itemNo} ${shortage.description}`
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-2 first:border-t-0" data-testid="shortage-row">
      <div className="flex min-h-11 min-w-11 items-center justify-center">
        <Checkbox
          checked={orderable && selected}
          disabled={!orderable}
          className="max-sm:h-11 max-sm:w-11"
          onCheckedChange={onToggle}
          aria-label={t('shortages.selectLine', { item: label })}
        />
      </div>
      <div className="min-w-0 flex-1 basis-48">
        <div className="font-medium break-words">{label}</div>
        <JobSummary shortage={shortage} />
        <ShortageStockLine shortage={shortage} />
        <ShortageSources shortage={shortage} onTransfer={onTransfer} />
      </div>
      <ShortageReserveButton shortage={shortage} />
      {shortage.catalogItemId ? null : (
        <>
          <Button type="button" variant="outline" size="sm" className="max-sm:min-h-11" data-action-id={ENTITY_ACTION_IDS.workshopPartRequestAssign} onClick={() => setAssigning(true)}>
            {t('shortages.assign')}
          </Button>
          {assigning ? (
            <WorkshopPartRequestAssignDialog
              request={{ lineItemId: shortage.workshopTaskLineItemId, itemNo: shortage.itemNo, description: shortage.description }}
              open
              onOpenChange={setAssigning}
            />
          ) : null}
        </>
      )}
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
            onChange={(event) => onUnitCost(event.target.value)}
          />
        </div>
      ) : null}
    </li>
  )
}

export function VendorPicker({
  vendors,
  loaded,
  value,
  onChange,
  id,
  emptyHint,
}: {
  vendors: Vendor[]
  loaded: boolean
  value: string
  onChange: (id: string) => void
  id: string
  /** Replaces the generic "no vendor" line, e.g. with the parts no vendor carries. */
  emptyHint?: string
}) {
  const { t } = useTranslation('finance')
  if (!loaded) return null
  if (vendors.length === 0) return <p className="text-sm text-destructive" data-testid="no-vendor-hint">{emptyHint ?? t('shortages.noVendors')}</p>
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

function orderBlockedReason(t: TFunction<'finance'>, state: { vendorId: string; lineCount: number; costsValid: boolean; noFit: boolean }) {
  if (state.noFit) return t('shortages.reason.noFit')
  if (!state.vendorId) return t('shortages.reason.vendor')
  if (state.lineCount === 0) return t('shortages.reason.lines')
  return state.costsValid ? null : t('shortages.reason.cost')
}

function useGroupOrder(group: ShortageGroup, vendors: Vendor[], onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const order = useOrderShortages()
  const orderable = group.shortages.filter(isOrderable)
  // Lines that free stock (AUT-2763) or an open transfer (AUT-3545) already covers start unselected, so nothing is bought twice.
  // The user's own choice is kept per line: a refetch may change the default, never what the user ticked or unticked.
  const [choices, setChoices] = useState<Record<string, boolean>>({})
  const [costs, setCosts] = useState<Record<string, string>>({})
  const [chosenVendorId, setVendorId] = useState('')

  const costOf = (shortage: PartsShortage) => costs[shortage.workshopTaskLineItemId] ?? shortage.suggestedUnitCost ?? ''
  const isSelected = (shortage: PartsShortage) => choices[shortage.workshopTaskLineItemId] ?? !(isCoveredByStock(shortage) || isCoveredByTransfer(shortage))
  const selected = orderable.filter(isSelected)
  const parsed = selected.map((shortage) => ({ shortage, unitCost: parseUnitCost(costOf(shortage)) }))
  const brandIds = articleBrandIds(selected)
  const fittingVendors = vendorsForBrands(vendors, brandIds)
  const vendorId = fittingVendors.some((vendor) => vendor.id === chosenVendorId) ? chosenVendorId : ''
  const blockers = fittingVendors.length === 0 ? blockingShortages(vendors, selected) : []
  const ready = Boolean(vendorId) && parsed.length > 0 && parsed.every((line) => line.unitCost !== null)
  const reason = orderBlockedReason(t, { vendorId, lineCount: parsed.length, costsValid: parsed.every((line) => line.unitCost !== null), noFit: vendors.length > 0 && fittingVendors.length === 0 })

  const submit = () => {
    if (!ready) return
    const lines = parsed.map(({ shortage, unitCost }) => ({ shortage, unitCost: unitCost ?? 0 }))
    onAlreadyOrdered([])
    order.mutate(
      { vehicleMakeBrandId: group.brandId, vendorId, lines },
      {
        onSuccess: (purchaseOrder) => {
          toast.success(t('shortages.ordered', { orderNumber: purchaseOrder.order_number }))
          void navigate(`/purchase-orders/${purchaseOrder.id}`)
        },
        onError: (error) => {
          const taken = alreadyOrderedLines(error)
          onAlreadyOrdered(taken)
          // The page notice names each existing order with its link, so no toast repeats it.
          if (taken.length === 0) toast.error(getErrorMessage(error, t('shortages.orderFailed')))
        },
      },
    )
  }

  return {
    vendorId,
    setVendorId,
    fittingVendors,
    blockers,
    ready,
    reason,
    submit,
    isPending: order.isPending,
    isSelected,
    costOf,
    setCost: (shortage: PartsShortage, value: string) =>
      setCosts((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: value })),
    toggle: (shortage: PartsShortage) =>
      setChoices((previous) => ({ ...previous, [shortage.workshopTaskLineItemId]: !isSelected(shortage) })),
  }
}

export function ShortageGroupCard({
  group,
  vendors,
  vendorsLoaded,
  onTransfer,
  onAlreadyOrdered,
}: {
  onTransfer: StartShortageTransfer
  onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void
  group: ShortageGroup
  vendors: Vendor[]
  vendorsLoaded: boolean
}) {
  const { t } = useTranslation('finance')
  const state = useGroupOrder(group, vendors, onAlreadyOrdered)
  const emptyHint =
    state.blockers.length > 0
      ? t('shortages.noVendorForParts', { parts: state.blockers.map((shortage) => shortage.catalogItemBrandName ? `${shortage.itemNo} (${shortage.catalogItemBrandName})` : shortage.itemNo).join(', ') })
      : undefined
  const groupId = `shortage-${shortageGroupKey(group.brandId, group.make)}`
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
              unitCost={state.costOf(shortage)}
              onToggle={() => state.toggle(shortage)}
              onUnitCost={(value) => state.setCost(shortage, value)}
              onTransfer={onTransfer}
            />
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <VendorPicker vendors={state.fittingVendors} loaded={vendorsLoaded} value={state.vendorId} onChange={state.setVendorId} id={groupId} emptyHint={emptyHint} />
          <div className="grid gap-1 max-sm:w-full">
            <SubmitButtonPending
              pending={state.isPending}
              label={t('shortages.order')}
              onClick={state.submit}
              disabled={!state.ready}
              describedBy={disabledReasonDescribedBy(`${groupId}-reason`, state.reason)}
              className="max-sm:min-h-11 max-sm:w-full"
            />
            <DisabledReason id={`${groupId}-reason`} reason={state.reason} />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
