import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { PartsShortage } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { WorkshopPartRequestAssignDialog } from '@/features/workshop/components/WorkshopPartRequestAssignDialog'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { formatDate, formatQuantity } from '@/lib/format'
import { ShortageDraftPicker, type DraftOrder } from './ShortageDraftPicker'
import { ShortageUnitCostField } from './ShortageUnitCostField'
import { ShortageSources } from './ShortageSources'
import { ShortageReserveButton, ShortageStockLine } from './ShortageStockLine'
import { ShortageVendorPicker } from './ShortageVendorPicker'
import { useShortageVendor } from './use-shortage-vendor'
import type { ShortageOrder } from './use-shortage-order'
import type { StartShortageTransfer } from './use-shortage-transfer'
import { blockingShortages, isOrderable, parseUnitCost, type VendorChoice } from './shortage-groups'
import { useCardOrderPalette, type RegisterShortageOrder } from './use-shortage-reserve'
import type { ShortageSelection } from './use-shortage-selection'

function JobSummary({ shortage }: { shortage: PartsShortage }) {
  const { t } = useTranslation('finance')
  return (
    <div className="min-w-0 text-sm text-muted-foreground">
      <Link to={`/workshop/orders/${shortage.workshopOrderId}`} className="font-medium text-foreground hover:underline">
        {shortage.workshopOrderNumber}
      </Link>
      {shortage.customerName ? ` · ${shortage.customerName}` : ''}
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
              request={{
                lineItemId: shortage.workshopTaskLineItemId,
                itemNo: shortage.itemNo,
                description: shortage.description,
                orderNumber: shortage.workshopOrderNumber,
                plate: shortage.plate,
              }}
              open
              onOpenChange={setAssigning}
            />
          ) : null}
        </>
      )}
      <div className="text-sm tabular-nums">
        {t('shortages.missing', { quantity: formatQuantity(Number(shortage.shortageQuantity)) })}
        <ShortageNotFoundNote bin={shortage.notFoundBin} />
      </div>
      {orderable ? (
        <ShortageUnitCostField shortage={shortage} required={selected} value={unitCost} onChange={onUnitCost} />
      ) : null}
    </li>
  )
}

/** Why a line that should be in stock is in the demand list (AUT-4108). */
function ShortageNotFoundNote({ bin }: { bin: string | null | undefined }) {
  const { t } = useTranslation('finance')
  if (!bin) return null
  return (
    <div className="text-muted-foreground" data-testid="shortage-not-found">
      {t('shortages.notFound', { bin })}
    </div>
  )
}

function orderBlockedReason(t: TFunction<'finance'>, state: { otherCardSending: boolean; vendorId: string; lineCount: number; costsValid: boolean }) {
  if (state.otherCardSending) return t('shortages.reason.sending')
  if (!state.vendorId) return t('shortages.reason.vendor')
  if (state.lineCount === 0) return t('shortages.reason.lines')
  return state.costsValid ? null : t('shortages.reason.cost')
}

type CardProps = {
  /** Unique id of the card, used for the control ids. */
  cardId: string
  title: string
  shortages: PartsShortage[]
  /** The vendor chosen or proposed for this card; null while there is none. */
  vendor: VendorChoice | null
  onVendorChange: (vendor: VendorChoice, shortages: PartsShortage[]) => void
  selection: ShortageSelection
  /** Open drafts of all vendors; the card offers those of its vendor. */
  drafts: (DraftOrder & { vendor_id: string })[]
  onTransfer: StartShortageTransfer
  onOrderReady: RegisterShortageOrder
  /** Sends the order; shared by all cards. */
  order: ShortageOrder
}

function useCardOrder({ cardId, shortages, vendor, onVendorChange, selection, drafts, order }: CardProps) {
  const { t } = useTranslation('finance')
  const isPending = order.sendingCardId === cardId
  const otherCardSending = order.isPending && !isPending

  const orderable = shortages.filter(isOrderable)
  const selected = orderable.filter(selection.isSelected)
  // Nothing is ticked at the start (AUT-4406): then the vendor is proposed for all lines of the card.
  const supplier = useShortageVendor(selected.length > 0 ? selected : orderable, vendor, (picked) => onVendorChange(picked, selected.length > 0 ? selected : shortages))
  const vendorId = supplier.vendor?.id ?? ''
  const parsed = selected.map((shortage) => ({ shortage, unitCost: parseUnitCost(selection.costOf(shortage, vendorId)) }))
  const vendorDrafts = drafts.filter((draft) => draft.vendor_id === vendorId)
  const chosenDraftId = selection.draftOf(cardId)
  const draftId = vendorDrafts.some((draft) => draft.id === chosenDraftId) ? chosenDraftId : ''
  const blockers = supplier.noFit ? blockingShortages(selected) : []
  const costsValid = parsed.every((line) => line.unitCost !== null)
  const ready = !order.isPending && Boolean(vendorId) && parsed.length > 0 && costsValid
  const reason = orderBlockedReason(t, { otherCardSending, vendorId, lineCount: parsed.length, costsValid })

  const submit = () => {
    if (!ready) return
    const lines = parsed.map(({ shortage, unitCost }) => ({ shortage, unitCost: unitCost ?? 0 }))
    order.send(cardId, { vendorId, ...(draftId ? { purchaseOrderId: draftId } : {}), lines })
  }

  return { orderable, selectedCount: selected.length, supplier, vendorDrafts, draftId, blockers, ready, reason, submit, isPending }
}

/** Title of the card with the checkbox for all its lines that can be ordered (AUT-4406). */
function ShortageGroupHeader({ title, orderable, selectedCount, onSelectAll }: {
  title: string
  orderable: PartsShortage[]
  selectedCount: number
  onSelectAll: (selected: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const allSelected = selectedCount > 0 && selectedCount === orderable.length
  return (
    <CardHeader className="flex-row items-center gap-x-3 space-y-0">
      <div className="flex min-h-11 min-w-11 items-center justify-center">
        <Checkbox
          checked={selectedCount > 0 && !allSelected ? 'indeterminate' : allSelected}
          disabled={orderable.length === 0}
          className="max-sm:h-11 max-sm:w-11"
          onCheckedChange={(checked) => onSelectAll(checked === true)}
          aria-label={t('shortages.selectGroup', { group: title })}
        />
      </div>
      <CardTitle className="min-w-0 break-words text-base font-semibold">{title}</CardTitle>
    </CardHeader>
  )
}

/** "Bestellen" or "Entwurf ergänzen", with the number of lines that will be ordered. */
function orderLabel(t: TFunction<'finance'>, draftId: string, lineCount: number) {
  const label = t(draftId ? 'shortages.appendDraft' : 'shortages.order')
  return lineCount > 0 ? t('shortages.withCount', { label, lines: lineCount }) : label
}

export function ShortageGroupCard(props: CardProps) {
  const { cardId, title, shortages, selection, onTransfer } = props
  const { t } = useTranslation('finance')
  const state = useCardOrder(props)
  const actionLabel = orderLabel(t, state.draftId, state.selectedCount)
  useCardOrderPalette(props.onOrderReady, cardId, `${actionLabel}: ${title}`, state.ready, state.submit)
  const emptyHint =
    state.blockers.length > 0
      ? t('shortages.noVendorForParts', { parts: state.blockers.map((shortage) => shortage.catalogItemBrandName ? `${shortage.itemNo} (${shortage.catalogItemBrandName})` : shortage.itemNo).join(', ') })
      : undefined
  return (
    <Card data-testid="shortage-group">
      <ShortageGroupHeader
        title={title}
        orderable={state.orderable}
        selectedCount={state.selectedCount}
        onSelectAll={(selected) => selection.setSelected(state.orderable, selected)}
      />
      <CardContent className="space-y-4">
        <ul>
          {shortages.map((shortage) => (
            <ShortageRow
              key={shortage.workshopTaskLineItemId}
              shortage={shortage}
              selected={selection.isSelected(shortage)}
              unitCost={selection.costOf(shortage, state.supplier.vendor?.id ?? '')}
              onToggle={() => selection.toggle(shortage)}
              onUnitCost={(value) => selection.setCost(shortage, value)}
              onTransfer={onTransfer}
            />
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3 max-sm:w-full">
            <ShortageVendorPicker supplier={state.supplier} id={cardId} emptyHint={emptyHint} />
            <ShortageDraftPicker drafts={state.vendorDrafts} value={state.draftId} onChange={(draftId) => selection.setDraft(cardId, draftId)} id={`${cardId}-draft`} />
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
