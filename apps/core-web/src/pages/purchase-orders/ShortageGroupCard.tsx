import { useEffect, useRef, useState } from 'react'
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
import { ShortageDraftPicker, type DraftOrder } from './ShortageDraftPicker'
import { ShortageSources } from './ShortageSources'
import { ShortageReserveButton, ShortageStockLine } from './ShortageStockLine'
import type { StartShortageTransfer } from './use-shortage-transfer'
import { articleBrandIds, blockingShortages, isOrderable, parseUnitCost, vendorsForBrands } from './shortage-groups'
import type { RegisterShortageOrder } from './use-shortage-reserve'
import type { ShortageSelection } from './use-shortage-selection'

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

type CardProps = {
  /** Unique id of the card, used for the control ids. */
  cardId: string
  title: string
  shortages: PartsShortage[]
  /** The vendor chosen or proposed for this card; empty while there is none. */
  vendorId: string
  onVendorChange: (vendorId: string, shortages: PartsShortage[]) => void
  selection: ShortageSelection
  /** Open drafts of all vendors; the card offers those of its vendor. */
  drafts: (DraftOrder & { vendor_id: string })[]
  vendors: Vendor[]
  vendorsLoaded: boolean
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  onAlreadyOrdered: (lines: AlreadyOrderedLine[]) => void
}

/** Offers the card's order in Cmd+K while its button is enabled (ADR-0036). */
function useCardOrderPalette(onOrderReady: RegisterShortageOrder, cardId: string, label: string, enabled: boolean, submit: () => void) {
  const submitRef = useRef(submit)
  useEffect(() => {
    submitRef.current = submit
  })
  useEffect(() => {
    if (!enabled) return
    onOrderReady(cardId, { label, run: () => submitRef.current() })
    return () => onOrderReady(cardId, null)
  }, [cardId, enabled, label, onOrderReady])
}

function useCardOrder({ shortages, vendorId: requestedVendorId, selection, drafts, vendors, onAlreadyOrdered }: CardProps) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const order = useOrderShortages()
  const [chosenDraftId, setDraftId] = useState('')

  const selected = shortages.filter(isOrderable).filter(selection.isSelected)
  const parsed = selected.map((shortage) => ({ shortage, unitCost: parseUnitCost(selection.costOf(shortage)) }))
  const fittingVendors = vendorsForBrands(vendors, articleBrandIds(selected))
  const vendorId = fittingVendors.some((vendor) => vendor.id === requestedVendorId) ? requestedVendorId : ''
  const vendorDrafts = drafts.filter((draft) => draft.vendor_id === vendorId)
  const draftId = vendorDrafts.some((draft) => draft.id === chosenDraftId) ? chosenDraftId : ''
  const blockers = fittingVendors.length === 0 ? blockingShortages(vendors, selected) : []
  const costsValid = parsed.every((line) => line.unitCost !== null)
  const ready = Boolean(vendorId) && parsed.length > 0 && costsValid
  const reason = orderBlockedReason(t, { vendorId, lineCount: parsed.length, costsValid, noFit: vendors.length > 0 && fittingVendors.length === 0 })

  const submit = () => {
    if (!ready) return
    const lines = parsed.map(({ shortage, unitCost }) => ({ shortage, unitCost: unitCost ?? 0 }))
    onAlreadyOrdered([])
    order.mutate(
      { vendorId, ...(draftId ? { purchaseOrderId: draftId } : {}), lines },
      {
        onSuccess: (purchaseOrder) => {
          toast.success(t(draftId ? 'shortages.appended' : 'shortages.ordered', { orderNumber: purchaseOrder.order_number }))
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

  return { selected, vendorId, fittingVendors, vendorDrafts, draftId, setDraftId, blockers, ready, reason, submit, isPending: order.isPending }
}

export function ShortageGroupCard(props: CardProps) {
  const { cardId, title, shortages, onVendorChange, selection, vendorsLoaded, onTransfer } = props
  const { t } = useTranslation('finance')
  const state = useCardOrder(props)
  const actionLabel = t(state.draftId ? 'shortages.appendDraft' : 'shortages.order')
  useCardOrderPalette(props.onOrderReady, cardId, `${actionLabel}: ${title}`, state.ready && !state.isPending, state.submit)
  const emptyHint =
    state.blockers.length > 0
      ? t('shortages.noVendorForParts', { parts: state.blockers.map((shortage) => shortage.catalogItemBrandName ? `${shortage.itemNo} (${shortage.catalogItemBrandName})` : shortage.itemNo).join(', ') })
      : undefined
  return (
    <Card data-testid="shortage-group">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul>
          {shortages.map((shortage) => (
            <ShortageRow
              key={shortage.workshopTaskLineItemId}
              shortage={shortage}
              selected={selection.isSelected(shortage)}
              unitCost={selection.costOf(shortage)}
              onToggle={() => selection.toggle(shortage)}
              onUnitCost={(value) => selection.setCost(shortage, value)}
              onTransfer={onTransfer}
            />
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3 max-sm:w-full">
            <VendorPicker
              vendors={state.fittingVendors}
              loaded={vendorsLoaded}
              value={state.vendorId}
              onChange={(id) => onVendorChange(id, state.selected.length > 0 ? state.selected : shortages)}
              id={cardId}
              emptyHint={emptyHint}
            />
            <ShortageDraftPicker drafts={state.vendorDrafts} value={state.draftId} onChange={state.setDraftId} id={`${cardId}-draft`} />
          </div>
          <div className="grid gap-1 max-sm:w-full">
            <SubmitButtonPending
              pending={state.isPending}
              label={actionLabel}
              onClick={state.submit}
              disabled={!state.ready}
              describedBy={disabledReasonDescribedBy(`${cardId}-reason`, state.reason)}
              className="max-sm:min-h-11 max-sm:w-full"
            />
            <DisabledReason id={`${cardId}-reason`} reason={state.reason} />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
