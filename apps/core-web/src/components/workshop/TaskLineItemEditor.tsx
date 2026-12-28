import { resolvePartsPrices, type ResolvedPartsPrice } from '@/api/parts-pricing'
import type { components } from '@/api/generated/openapi'
import { PriceNote, type PriceNoteProps } from '@/components/parts/PriceNote'
import { LineDiscountField } from './LineDiscountField'
import type { LineDiscountPatch } from './line-discount'
import { useEffect, useRef, useState } from 'react'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import { partBrandDescription, stripLeadingNoBrand } from '@/lib/part-line-text'
import { LineItemTableError, useLineItemFieldError } from './useLineItemFieldError'
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react'
import { motion } from 'framer-motion'
import { CircleDollarSign, Clock3, Package, Receipt, Trash2 } from 'lucide-react'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
  chosenLaborTime,
  isStagedLaborLoading,
  laborQtyText,
  stagedLaborPrice,
  stagedLaborQtyText,
  laborStandardHours,
  needsLaborTimeChoice,
  stagedLaborTime,
  type LaborResolveContext,
  type LaborResolvedHint,
  type LaborStandardTimeSource,
  type LaborTimeCandidate,
  type StagedLaborTime,
} from './labor-resolution'
import { LaborTimeChoice, LaborTimeSourceBadge } from './LaborTimeChoice'
import {
  buildFreeTextDraft,
  buildLaborMetadata,
  mergeLineItem,
  sumLineItems,
} from './task-line-item-edits'
import { useLineItemUpdates } from './useLineItemUpdates'
import { useStagedLineRemove } from './useStagedLineRemove'
import { LineNumberInput } from './LineNumberInput'
import {
  StandardFeeAutoBadge,
  StandardFeeGroup,
  standardFeeDraft,
  standardFeeLineFields,
  useStandardFeeSuggestions,
} from './standard-fee-lines'
import { ADD_REASON_ID, QuickEntryStatus } from './QuickEntryStatus'
import { useQuickEntryQty } from './useQuickEntryQty'
import { FreeTextLineOptions } from './FreeTextLineOptions'
import { DeductionLineDetails } from './DeductionLineDetails'
import { LinePriceHint } from './LinePriceHint'
import { CoreLineControls } from './CoreLineControls'
import { QuickEntryPrice } from './QuickEntryPrice'
import { useFreeTextPrice } from './useFreeTextPrice'
import { StagedLaborHint } from './StagedLaborHint'
import { useStagedLabor } from './useStagedLaborResolution'
import { PartStatusBadge } from '@/components/inventory/PartStatusBadge'
import { useCatalogSearch } from '@/api/workshop'
import type { AvailableStandardFee } from '@/api/standard-fees'
import type {
  CatalogPartSearchItem,
  CatalogLaborSearchItem,
  WorkshopLineItemType,
  CostBearer,
} from '@/api/types'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { useUndoIssueWorkshopPartLine } from '@/api/workshop-part-lines'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { PartBlockerList } from '@/features/workshop/components/PartBlockerList'
import { StagedLineRemoveDialog } from './StagedLineRemoveDialog'
import { OnOrderRemoveDialog } from '@/features/part-cancellations/OnOrderRemoveDialog'
import { useOnOrderPartLineRemoval } from './useOnOrderPartLineRemoval'
import { partBlockerLabel } from '@/features/workshop/part-blockers'
import { runUndoIssue } from '@/features/workshop/run-part-line-action'
import { UndoIssueBinDialog } from '@/features/workshop/components/UndoIssueBinDialog'
import { Badge } from '@/components/ui/badge'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Button } from '@/components/ui/button'
import { LineVatField, type LineVat } from '@/components/workshop/LineVatField'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { RequestedTextNote } from '@/components/workshop/RequestedTextNote'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import { disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

type PriceSource = components['schemas']['PriceSource']

export interface TaskLineItem {
  id: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  /** The mechanic's own request text (AUT-2309). */
  requestedText?: string | null
  replacesItemNo?: string | null
  replacementListPrice?: number | string | null
  qty: number
  unitPrice: number
  /** Price incl. VAT of a gross-priced line; dropped when the net price is edited. */
  grossUnitPrice?: number | null
  /** AUT-4066: set by the server when the price is under the purchase price. */
  belowCost?: boolean
  /** Set on lines that came from a labor package. */
  packageVersionId?: string | null
  laborOperationId?: string | null
  standardAw?: number | null
  standardTimeSource?: LaborStandardTimeSource | null
  standardTimeFitmentId?: string | null
  /** AUT-4352: the unit price is the operation's fixed price; `standardAw` is the time of one unit. */
  isFixedPrice?: boolean
  actualHours?: number | null
  internalCostRate?: number | null
  /** Stock item of a part; a part without it is free text. */
  catalogItemId?: string | null
  /** AUT-640: cost bearer of a saved line; null takes the task's. */
  costBearer?: CostBearer | null
  /** AUT-4070: the standard fee behind a fee line. */
  standardFeeId?: string | null
  /** AUT-4070: added by a trigger and not changed by hand since. */
  standardFeeAuto?: boolean
  /** AUT-4378: set on a deduction line (negative); account by id when new, by name when saved. */
  deductionReason?: string | null
  revenueGroupId?: number
  revenueAccountName?: string
  /** AUT-4368: VAT rate of a saved line and the reason of a 0 % line. */
  taxRate?: number
  taxReason?: string | null
  /** Part state of the server; with `blocksCompletion` the row offers the next step (issue, cancel, pick). */
  partExecutionStatus?: string | null
  blocksCompletion?: boolean
  stagedQty?: number
  consumedQty?: number
  /** Unit of the catalog item, from the server. */
  unit?: string
  returnLocationId?: string | null
  returnLocationLabel?: string | null
  onOrderQty?: number
  /** AUT-4354: line discount in percent and why the part costs what it costs. */
  lineDiscountPercent?: number
  lineDiscountAmount?: number
  priceSource?: PriceSource
  priceGroupCode?: string | null
  priceRuleName?: string
  /** AUT-644: core, deposit and exchange-part lines. */
  lineKind?: string | null
  linkedLineId?: string | null
  coreValueNet?: number | null
  starterBattery?: boolean
}

export interface TaskLineItemEditorProps {
  workshopOrderId: string
  /** With a vehicle and customer, labor time and rate follow the fitment and price group. */
  laborContext?: LaborResolveContext
  taskId: string
  /** AUT-4074: payer of new lines; a line with another payer is not merged into. */
  taskCostBearer?: CostBearer
  lineItems: TaskLineItem[]
  readOnly: boolean
  onLineItemsChange: (items: TaskLineItem[], options?: { returnLocationId?: string }) => void
}

interface StagedLineItemDraft {
  type: WorkshopLineItemType
  itemNo: string
  description: string
  unitPrice: number
  label: string
  isFreeText?: boolean
  catalogItemId?: string
  standardFeeId?: string
  taxRate?: number
  laborOperationId?: string
  standardAw?: number | null
  standardTimeSource?: LaborStandardTimeSource
  standardTimeFitmentId?: string
  isFixedPrice?: boolean
  timeCandidates?: LaborTimeCandidate[]
  timeReason?: StagedLaborTime['timeReason']
  hint?: LaborResolvedHint | null
  isResolving?: boolean
  priceSource?: PriceSource
  lineDiscountPercent?: number
  priceNote?: PriceNoteProps
}

const STABLE_EMPTY_LABOR: CatalogLaborSearchItem[] = []
const STABLE_EMPTY_PARTS: CatalogPartSearchItem[] = []
const SEARCH_DEBOUNCE_MS = 300
const MERGE_FLASH_DURATION_MS = 500
const QUANTITY_POP_DURATION_MS = 240

/** Row name for accessible labels: the description, else the item number. */
function lineName(item: TaskLineItem): string {
  return item.description || item.itemNo
}

function lineTypeBadgeLabel(type: WorkshopLineItemType, t: TFunction<'workshop'>): string {
  return t(`taskLineEditor.type.${type}`)
}

function formatHours(value: number | null | undefined) {
  if (value == null) return '—'
  return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function calculateEfficiencyRatio(
  standardAw: number | null | undefined,
  actualHours: number | null | undefined,
) {
  if (standardAw == null || actualHours == null || actualHours <= 0) return null
  return standardAw / actualHours
}

function getEfficiencyBadgeClass(ratio: number) {
  if (ratio >= 1) {
    return 'border-success/30 bg-success/15 text-success'
  }
  return 'border-warning/30 bg-warning/15 text-warning'
}

function ConsumedPartUndoButton({ item, orderId, taskId }: { item: TaskLineItem; orderId: string; taskId: string }) {
  const { t } = useTranslation('workshop')
  const undoIssue = useUndoIssueWorkshopPartLine()
  const [needsBin, setNeedsBin] = useState(false)
  const label = partBlockerLabel(item)
  return (
    <div className='mt-1'>
      <Button
        type='button'
        variant='outline'
        className='min-h-11 text-xs'
        disabled={undoIssue.isPending}
        data-action-id={ENTITY_ACTION_IDS.workshopPartLineUndoIssue}
        aria-label={t('partBlockers.undoIssueAria', { label })}
        onClick={() =>
          void runUndoIssue(
            () => undoIssue.mutateAsync({ orderId, taskId, lineItemId: item.id }),
            { done: t('partBlockers.undone'), failed: t('partBlockers.undoFailed') },
            () => setNeedsBin(true),
          )
        }
      >
        {t('partBlockers.undoIssue')}
      </Button>
      {needsBin && (
        <UndoIssueBinDialog orderId={orderId} taskId={taskId} line={item} onClose={() => setNeedsBin(false)} />
      )}
    </div>
  )
}

/** Next step of a part that blocks completing the task (issue, return, cancel, pick) or undoing a consumed part. */
function LinePartActions({ item, readOnly, orderId, taskId }: { item: TaskLineItem; readOnly: boolean; orderId: string; taskId: string }) {
  if (readOnly || item.type !== 'PART') return null
  // A partly issued line is not CONSUMED yet, but it can only be reduced or removed after undoing the issue.
  return (
    <>
      {(item.consumedQty ?? 0) > 0 && <ConsumedPartUndoButton item={item} orderId={orderId} taskId={taskId} />}
      {item.blocksCompletion && (
        <div className='text-xs'>
          <PartBlockerList orderId={orderId} taskId={taskId} lines={[item]} />
        </div>
      )}
    </>
  )
}

function FreeTextPartBadge({ item, label }: { item: TaskLineItem; label: string }) {
  const isFreeText =
    (item.type === 'PART' && !item.catalogItemId) ||
    (item.type === 'LABOR' && !item.laborOperationId)
  if (!isFreeText) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {label}
    </Badge>
  )
}

function LaborGroup({ tw, items, onSelect }: {
  tw: TFunction<'workshop'>
  items: CatalogLaborSearchItem[]
  onSelect: (operation: CatalogLaborSearchItem) => void
}) {
  if (items.length === 0) return null
  return (
    <CommandGroup heading={tw('taskLineEditor.laborGroup')}>
          {items.map((operation) => (
            <CommandItem
              key={operation.id}
              onSelect={() => onSelect(operation)}
            >
              <div className='flex w-full items-center justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='text-xs font-medium'>{operation.code}</div>
                  <div className='truncate text-xs text-muted-foreground'>
                    {operation.description}
                  </div>
                </div>
                <div className='shrink-0 text-xs text-muted-foreground'>
                  {operation.timeSource === 'AMBIGUOUS'
                    ? tw('taskLineEditor.timeChoice.several')
                    : tw('taskLineEditor.laborHours', { hours: formatHours(operation.standardHours) })}
                </div>
              </div>
            </CommandItem>
          ))}
        </CommandGroup>
  )
}

function PartGroup({ tw, items, onSelect }: {
  tw: TFunction<'workshop'>
  items: CatalogPartSearchItem[]
  onSelect: (part: CatalogPartSearchItem) => void
}) {
  if (items.length === 0) return null
  return (
    <CommandGroup heading={tw('taskLineEditor.partsGroup')}>
          {items.map((part) => (
            <CommandItem
              key={part.id}
              onSelect={() => onSelect(part)}
            >
              <div className='flex w-full items-center justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='text-xs font-medium'>
                    {part.supplierPartNumber}
                    {part.oemNumber ? ` · OEM ${part.oemNumber}` : ''}
                  </div>
                  <div className='truncate text-xs text-muted-foreground'>
                    {partBrandDescription(part.brand, part.description)}
                  </div>
                  <PartStatusBadge inactive={part.discontinued} discontinued={part.discontinued} />
                </div>
                <div className='shrink-0 text-right text-xs text-muted-foreground'>
                  <div>{formatCurrency(part.retailPrice ?? 0)}</div>
                  <div>{tw('taskLineEditor.stock', { qty: part.quantityOnHand })}</div>
                </div>
              </div>
            </CommandItem>
          ))}
        </CommandGroup>
  )
}

interface SuggestionListProps {
  tw: TFunction<'workshop'>
  isSearchingCatalog: boolean
  hasResults: boolean
  laborSuggestions: CatalogLaborSearchItem[]
  partSuggestions: CatalogPartSearchItem[]
  feeSuggestions: AvailableStandardFee[]
  searchText: string
  onFreeText: Parameters<typeof FreeTextLineOptions>[0]['onSelect']
  onLabor: (operation: CatalogLaborSearchItem) => void
  onPart: (part: CatalogPartSearchItem) => void
  onFee: (fee: AvailableStandardFee) => void
}

function SuggestionList({
  tw,
  isSearchingCatalog,
  hasResults,
  laborSuggestions,
  partSuggestions,
  feeSuggestions,
  searchText,
  onFreeText,
  onLabor,
  onPart,
  onFee,
}: SuggestionListProps) {
  const listRef = useRef<HTMLDivElement>(null)
  // The list hangs below the input: keep it clear of the sticky totals bar and the phone nav.
  useEffect(() => {
    listRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isSearchingCatalog, laborSuggestions.length, partSuggestions.length, feeSuggestions.length])
  return (
    <div
      ref={listRef}
      className='scroll-mb-[calc(var(--sticky-bottom-chrome-h,0px)+var(--phone-nav-h,0px)+1rem)] absolute left-0 top-full z-20 mt-1 w-max min-w-64 max-w-[calc(100vw-3rem)] rounded-md sm:w-full sm:max-w-none border bg-popover shadow-md'
    >
      <Command shouldFilter={false}>
        <CommandList className='max-h-64' aria-label={tw('taskLineEditor.suggestionsAria')}>
          {!isSearchingCatalog && !hasResults && (
            <div className='px-2 py-3 text-center text-xs text-muted-foreground'>
              {tw('taskLineEditor.noResults')}
            </div>
          )}
          {!isSearchingCatalog && !hasResults && (
            <FreeTextLineOptions text={searchText} onSelect={onFreeText} />
          )}
          <LaborGroup tw={tw} items={laborSuggestions} onSelect={onLabor} />
      <PartGroup tw={tw} items={partSuggestions} onSelect={onPart} />
      <StandardFeeGroup items={feeSuggestions} onSelect={onFee} />
      {!isSearchingCatalog && hasResults && (
            <FreeTextLineOptions text={searchText} onSelect={onFreeText} />
          )}
          {isSearchingCatalog && (
            <div className='px-2 py-2 text-xs text-muted-foreground'>{tw('taskLineEditor.searching')}</div>
          )}
        </CommandList>
      </Command>
    </div>
  )
}

interface TaskLineItemRowProps {
  item: TaskLineItem
  highlightedRowId: string | null
  poppedQtyRowId: string | null
  readOnly: boolean
  workshopOrderId: string
  taskId: string
  lineError: ReturnType<typeof useLineItemFieldError>
  tw: TFunction<'workshop'>
  removeLineItem: (id: string) => void
  updateLaborActualHours: (id: string, hours: number | null) => void
  updateLineItemQuantity: (id: string, qty: number) => void
  updateLineItemUnitPrice: (id: string, price: number) => void
  updateLineItemDiscount: (id: string, patch: LineDiscountPatch) => void
  updateLineItemVat: (id: string, vat: LineVat) => void
}

/** AUT-4352: says that the line has a fixed price, or is free of charge. */
function FixedPriceBadge({ item, tw }: { item: TaskLineItem; tw: TFunction<'workshop'> }) {
  if (!item.isFixedPrice) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {tw(item.unitPrice === 0 ? 'taskLineEditor.freeOfCharge' : 'taskLineEditor.fixedPrice')}
    </Badge>
  )
}

interface LaborLineDetailsProps {
  item: TaskLineItem
  readOnly: boolean
  tw: TFunction<'workshop'>
  lineError: ReturnType<typeof useLineItemFieldError>
  updateLaborActualHours: (id: string, hours: number | null) => void
}

function LaborLineDetails({ item, readOnly, tw, lineError, updateLaborActualHours }: LaborLineDetailsProps) {
  const standardHours = laborStandardHours(item)
  const efficiencyRatio = calculateEfficiencyRatio(standardHours, item.actualHours)
  return (
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant='outline' className='text-xs'>
          {tw('taskLineEditor.standardAw', { hours: formatHours(standardHours) })}
        </Badge>
        <LaborTimeSourceBadge source={item.standardTimeSource} />
        <FixedPriceBadge item={item} tw={tw} />
        {readOnly ? (
          <Badge variant='outline' className='text-xs'>
            {tw('taskLineEditor.actualHours')} {formatHours(item.actualHours)}
          </Badge>
        ) : (
          <div className='flex items-center gap-1'>
            <span className='text-xs text-muted-foreground'>
              {tw('taskLineEditor.actualHours')}
            </span>
            <LineNumberInput
              key={`${item.id}-${item.actualHours ?? 'none'}`}
              kind='hours'
              value={item.actualHours ?? null}
              ariaLabel={tw('taskLineEditor.actualHoursAria')}
              className='w-20'
              onCommit={(hours) => updateLaborActualHours(item.id, hours)}
              serverError={lineError.fieldError(item.id, 'actualHours')}
              refusedValue={lineError.refusedValue(item.id, 'actualHours')}
              onRevert={lineError.dismiss}
            />
          </div>
        )}
        {efficiencyRatio != null && (
          <Badge
            variant='outline'
            className={`text-xs ${getEfficiencyBadgeClass(efficiencyRatio)}`}
          >
            {tw('taskLineEditor.efficiency', {
              ratio: formatNumber(efficiencyRatio, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
            })}
          </Badge>
        )}
      </div>
  )
}

interface QtyCellProps {
  item: TaskLineItem
  readOnly: boolean
  tw: TFunction<'workshop'>
  lineError: ReturnType<typeof useLineItemFieldError>
  popped: boolean
  updateLineItemQuantity: (id: string, qty: number) => void
}

function QtyCell({ item, readOnly, tw, lineError, popped, updateLineItemQuantity }: QtyCellProps) {
  return (
    <>
      {readOnly ? (
        item.qty
      ) : (
        <motion.div
          animate={
            popped
              ? { scale: [1, 1.2, 1] }
              : { scale: 1 }
          }
          transition={{ duration: 0.24, ease: 'easeOut' }}
          className='origin-center'
        >
          <LineNumberInput
            key={`${item.id}-${item.qty}`}
            kind='qty'
            value={item.qty}
            ariaLabel={tw('taskLineEditor.quantityAria', { name: lineName(item) })}
            className='w-16'
            onCommit={(qty) => qty !== null && updateLineItemQuantity(item.id, qty)}
            serverError={lineError.fieldError(item.id, 'qty')}
            refusedValue={lineError.refusedValue(item.id, 'qty')}
            onRevert={lineError.dismiss}
          />
        </motion.div>
      )}
    </>
  )
}

interface PriceCellProps {
  item: TaskLineItem
  readOnly: boolean
  tw: TFunction<'workshop'>
  lineError: ReturnType<typeof useLineItemFieldError>
  updateLineItemUnitPrice: (id: string, price: number) => void
}

function PriceCell({ item, readOnly, tw, lineError, updateLineItemUnitPrice }: PriceCellProps) {
  if (readOnly) return formatCurrency(item.unitPrice)
  return (
    <LineNumberInput
      key={`${item.id}-${item.unitPrice}`}
      kind='price'
      value={item.unitPrice}
      ariaLabel={tw('taskLineEditor.unitPriceAria', { name: lineName(item) })}
      className='w-32'
      onCommit={(price) => price !== null && updateLineItemUnitPrice(item.id, price)}
      serverError={lineError.fieldError(item.id, 'unitPrice')}
      refusedValue={lineError.refusedValue(item.id, 'unitPrice')}
      onRevert={lineError.dismiss}
    />
  )
}

/** Price group of a part line and the discount of every line but a deduction. */
function LinePriceDetails({
  item,
  readOnly,
  onDiscount,
}: {
  item: TaskLineItem
  readOnly: boolean
  onDiscount: (patch: LineDiscountPatch) => void
}) {
  const percent = item.lineDiscountPercent ?? 0
  const amount = item.lineDiscountAmount ?? 0
  return (
    <>
      {item.type === 'PART' && (
        <PriceNote
          groupCode={item.priceSource === 'MANUAL' ? null : item.priceGroupCode}
          ruleName={item.priceRuleName}
        />
      )}
      {!readOnly && !item.deductionReason && (
        <LineDiscountField
          percent={percent}
          amount={amount}
          lineAmount={item.qty * item.unitPrice}
          lineName={lineName(item)}
          onCommit={onDiscount}
        />
      )}
      {readOnly && <LineDiscountText percent={percent} amount={amount} />}
    </>
  )
}

function LineDiscountText({ percent, amount }: { percent: number; amount: number }) {
  const { t } = useTranslation('workshop')
  if (!percent && !amount) return null
  return (
    <p className="text-xs text-muted-foreground">
      {amount
        ? t('taskLineEditor.discountAmountValue', { amount: formatCurrency(amount) })
        : t('taskLineEditor.discountValue', { percent })}
    </p>
  )
}

/**
 * Below 30rem of editor width (an open task on a phone) each line is a stacked card instead of a table row, so
 * Menge and Einzelpreis stay on screen without sideways scrolling: type, number and delete on top, the description,
 * then quantity and price with their column names (AUT-2719).
 */
const LINE_TABLE_STACKED = '@max-[30rem]/lineedit:block @max-[30rem]/lineedit:w-full'
const LINE_HEAD_STACKED = '@max-[30rem]/lineedit:sr-only'
const LINE_BODY_STACKED = '@max-[30rem]/lineedit:block'
const LINE_ROW_STACKED =
  '@max-[30rem]/lineedit:grid @max-[30rem]/lineedit:grid-cols-[auto_minmax(0,1fr)_auto] @max-[30rem]/lineedit:items-center @max-[30rem]/lineedit:gap-x-2 @max-[30rem]/lineedit:gap-y-2 @max-[30rem]/lineedit:px-3 @max-[30rem]/lineedit:py-3'
const LINE_CELL = 'px-2 @max-[30rem]/lineedit:block @max-[30rem]/lineedit:p-0 @max-[30rem]/lineedit:min-w-0'
const LINE_CELL_TYPE = `${LINE_CELL} @max-[30rem]/lineedit:col-start-1 @max-[30rem]/lineedit:row-start-1`
const LINE_CELL_ITEM_NO = `${LINE_CELL} @max-[30rem]/lineedit:col-start-2 @max-[30rem]/lineedit:row-start-1 @max-[30rem]/lineedit:break-words`
const LINE_CELL_DELETE = `${LINE_CELL} @max-[30rem]/lineedit:col-start-3 @max-[30rem]/lineedit:row-start-1 @max-[30rem]/lineedit:justify-self-end`
const LINE_CELL_DESCRIPTION = `${LINE_CELL} @max-[30rem]/lineedit:col-span-3`
const LINE_CELL_LABELED = '@max-[30rem]/lineedit:flex @max-[30rem]/lineedit:items-center @max-[30rem]/lineedit:gap-2 @max-[30rem]/lineedit:before:text-xs @max-[30rem]/lineedit:before:text-muted-foreground @max-[30rem]/lineedit:before:content-[attr(data-label)]'
const LINE_CELL_QTY = `${LINE_CELL} ${LINE_CELL_LABELED} @max-[30rem]/lineedit:col-span-1 @max-[30rem]/lineedit:col-start-1`
const LINE_CELL_PRICE = `${LINE_CELL} ${LINE_CELL_LABELED} @max-[30rem]/lineedit:col-span-3 @max-[30rem]/lineedit:col-start-1 @max-[30rem]/lineedit:justify-self-start`

function TaskLineItemRow({
  item,
  highlightedRowId,
  poppedQtyRowId,
  readOnly,
  workshopOrderId,
  taskId,
  lineError,
  tw,
  removeLineItem,
  updateLaborActualHours,
  updateLineItemQuantity,
  updateLineItemUnitPrice,
  updateLineItemDiscount,
  updateLineItemVat,
}: TaskLineItemRowProps) {
  // Amount of a deduction is changed by removing and adding it again.
  const amountReadOnly = readOnly || Boolean(item.deductionReason)
  return (
    <TableRow
      key={item.id}
      data-line-item-id={item.id}
      tabIndex={-1}
      className={`transition-colors duration-500 ${LINE_ROW_STACKED} ${
        highlightedRowId === item.id
          ? 'bg-info/10'
          : ''
      }`}
    >
      <TableCell className={LINE_CELL_TYPE}>
        <Badge
          variant={item.type === 'LABOR' ? 'secondary' : 'outline'}
        >
          {lineTypeBadgeLabel(item.type, tw)}
        </Badge>
      </TableCell>
      <TableCell className={`font-medium ${LINE_CELL_ITEM_NO}`}>{item.itemNo}</TableCell>
      <TableCell className={LINE_CELL_DESCRIPTION}>
        <div className='space-y-1'>
          <div className='text-muted-foreground'>{stripLeadingNoBrand(item.description)}</div>
          <RequestedTextNote requestedText={item.requestedText} description={item.description} />
          <ReplacedPartNote replacesItemNo={item.replacesItemNo} listPrice={item.replacementListPrice} unitPrice={item.unitPrice} />
          <FreeTextPartBadge item={item} label={tw('taskLineEditor.freeText')} />
          <DeductionLineDetails item={item} />
          <LinePriceDetails item={item} readOnly={readOnly} onDiscount={(patch) => updateLineItemDiscount(item.id, patch)} />
          <StandardFeeAutoBadge auto={item.standardFeeAuto} />
          <LinePriceHint line={item} />
          <LineVatField
            taxRate={item.taxRate}
            taxReason={item.taxReason}
            lineName={lineName(item)}
            readOnly={readOnly}
            onChange={(vat) => updateLineItemVat(item.id, vat)}
          />
          <LineSupplyInfo lineId={item.id} />
          <CoreLineControls item={item} readOnly={readOnly} orderId={workshopOrderId} taskId={taskId} />
          <LinePartActions item={item} readOnly={readOnly} orderId={workshopOrderId} taskId={taskId} />
          {item.type === 'LABOR' && (
            <LaborLineDetails
              item={item}
              readOnly={readOnly}
              tw={tw}
              lineError={lineError}
              updateLaborActualHours={updateLaborActualHours}
            />
          )}
        </div>
      </TableCell>
      <TableCell className={LINE_CELL_QTY} data-label={tw('taskLineEditor.colQty')}>
        <QtyCell
          item={item}
          readOnly={amountReadOnly}
          tw={tw}
          lineError={lineError}
          popped={poppedQtyRowId === item.id}
          updateLineItemQuantity={updateLineItemQuantity}
        />
      </TableCell>
      <TableCell className={LINE_CELL_PRICE} data-label={tw('taskLineEditor.colUnitPrice')}>
        <PriceCell
          item={item}
          readOnly={amountReadOnly}
          tw={tw}
          lineError={lineError}
          updateLineItemUnitPrice={updateLineItemUnitPrice}
        />
      </TableCell>
      {!readOnly && (
        <TableCell className={LINE_CELL_DELETE}>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='h-7 w-7 text-destructive hover:text-destructive'
            aria-label={tw('taskLineEditor.deleteLineAria', { name: lineName(item) })}
            onClick={() => removeLineItem(item.id)}
          >
            <Trash2 className='h-3.5 w-3.5' />
          </Button>
        </TableCell>
      )}
    </TableRow>
  )
}

function stagedPrice(price: ResolvedPartsPrice): Partial<StagedLineItemDraft> {
  const discount = Number(price.discount_percent)
  return {
    unitPrice: Number(price.unit_price),
    priceSource: price.price_source,
    lineDiscountPercent: discount > 0 ? discount : undefined,
    priceNote: {
      groupCode: price.price_group_code,
      ruleName: price.rule_name,
      belowCost: price.below_cost,
      noPrice: price.no_price,
    },
  }
}

/** A part from stock is priced by the server. */
function serverPricedDraft(catalogItemId: string | null | undefined): Pick<StagedLineItemDraft, 'priceSource'> {
  return catalogItemId ? { priceSource: 'COMMON_PRICE' } : {}
}

/** The server's price for this customer while the part is still staged; it prices the line again on save. */
async function showStagedPartPrice(
  partId: string | null | undefined,
  context: LaborResolveContext | undefined,
  costBearer: CostBearer | undefined,
  setDraft: Dispatch<SetStateAction<StagedLineItemDraft | null>>,
) {
  if (!partId) return
  const [price] = await resolvePartsPrices({
    customer_id: context?.customerId ?? null,
    bill_to_customer_id: context?.billToCustomerId ?? null,
    vehicle_id: context?.vehicleId ?? null,
    // AUT-4074: the server prices the saved line for the task's payer; the merge compares the same price.
    cost_bearer: costBearer,
    part_ids: [partId],
  }).catch(() => [])
  if (price) setDraft((draft) => (draft?.catalogItemId === partId ? { ...draft, ...stagedPrice(price) } : draft))
}

function StagedPartPrice({ draft }: { draft: StagedLineItemDraft | null }) {
  const { t } = useTranslation('workshop')
  if (!draft?.priceSource) return null
  return (
    <div className="text-xs" data-testid="staged-part-price">
      {formatCurrency(draft.unitPrice)}
      {draft.lineDiscountPercent ? ` · ${t('taskLineEditor.discountValue', { percent: draft.lineDiscountPercent })}` : ''}
      <PriceNote {...draft.priceNote} />
    </div>
  )
}

function stagedPriceFields({ priceSource, lineDiscountPercent }: StagedLineItemDraft) {
  return {
    ...(priceSource ? { priceSource } : {}),
    ...(lineDiscountPercent ? { lineDiscountPercent } : {}),
  }
}

function resolveAddDisabledReason(
  isStagedLaborMetadataLoading: boolean,
  stagedLineItem: StagedLineItemDraft | null,
  missingRate: boolean,
  tw: TFunction<'workshop'>,
): string | null {
  if (isStagedLaborMetadataLoading) return tw('taskLineEditor.loadingLaborMeta')
  if (needsLaborTimeChoice(stagedLineItem)) return tw('taskLineEditor.addNeedsTime')
  if (missingRate) return tw('taskLineEditor.addNeedsRate')
  return stagedLineItem ? null : tw('taskLineEditor.addNeedsItem')
}

export function TaskLineItemEditor({
  workshopOrderId,
  laborContext,
  taskId,
  taskCostBearer,
  lineItems,
  readOnly,
  onLineItemsChange,
}: TaskLineItemEditorProps) {
  const lineError = useLineItemFieldError(taskId)
  const { t } = useTranslation('glossary')
  const { t: tw } = useTranslation('workshop')
  useEffect(() => {
    void ensureNamespaceLoaded('glossary')
    void ensureNamespaceLoaded('workshop')
  }, [])
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('')
  const { setNewQty, error: newQtyError, resetQty, validateQty, inputProps: qtyInputProps } = useQuickEntryQty()
  const [stagedLineItem, setStagedLineItem] = useState<StagedLineItemDraft | null>(null)
  const [freeTextPrice, freeTextPriceRef] = useFreeTextPrice(stagedLineItem, laborContext, searchQuery)
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null)
  const [poppedQtyRowId, setPoppedQtyRowId] = useState<string | null>(null)
  const itemInputRef = useRef<HTMLInputElement | null>(null)
  const qtyInputRef = useRef<HTMLInputElement | null>(null)
  const rowFlashTimeoutRef = useRef<number | null>(null)
  const qtyPopTimeoutRef = useRef<number | null>(null)

  const queryForSearch = stagedLineItem ? '' : debouncedSearchQuery
  const { data: catalogSearch, isFetching: isSearchingCatalog } = useCatalogSearch(
    queryForSearch,
    workshopOrderId,
    true,
  )
  const {
    resolveStagedLabor,
    internalCostRate: stagedLaborInternalCostRate,
    isFetchingOperation: isFetchingStagedLaborOperation,
  } = useStagedLabor(laborContext, stagedLineItem, setStagedLineItem, setNewQty)
  const laborSuggestions = catalogSearch?.labor ?? STABLE_EMPTY_LABOR
  const partSuggestions = catalogSearch?.parts ?? STABLE_EMPTY_PARTS
  const feeSuggestions = useStandardFeeSuggestions(queryForSearch, !readOnly)

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim())
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [searchQuery])

  useEffect(() => {
    return () => {
      if (rowFlashTimeoutRef.current) {
        window.clearTimeout(rowFlashTimeoutRef.current)
      }
      if (qtyPopTimeoutRef.current) {
        window.clearTimeout(qtyPopTimeoutRef.current)
      }
    }
  }, [])

  function clearQuickEntry() {
    setSearchQuery('')
    setDebouncedSearchQuery('')
    setStagedLineItem(null)
    requestAnimationFrame(() => itemInputRef.current?.focus())
  }

  function triggerMergeFeedback(lineItemId: string) {
    if (rowFlashTimeoutRef.current) {
      window.clearTimeout(rowFlashTimeoutRef.current)
    }
    if (qtyPopTimeoutRef.current) {
      window.clearTimeout(qtyPopTimeoutRef.current)
    }
    setHighlightedRowId(lineItemId)
    setPoppedQtyRowId(lineItemId)
    rowFlashTimeoutRef.current = window.setTimeout(() => {
      setHighlightedRowId(null)
    }, MERGE_FLASH_DURATION_MS)
    qtyPopTimeoutRef.current = window.setTimeout(() => {
      setPoppedQtyRowId(null)
    }, QUANTITY_POP_DURATION_MS)
  }

  function addOrMergeLineItem(next: TaskLineItem) {
    if (readOnly) return
    const { items, mergedId, mergedQty } = mergeLineItem(lineItems, next, taskCostBearer)
    onLineItemsChange(items)
    if (mergedId) {
      triggerMergeFeedback(mergedId)
      toast.success(tw('taskLineEditor.mergedQty', { qty: formatNumber(mergedQty) }))
    }

    resetQty()
    clearQuickEntry()
  }

  function stageLaborOperation(operation: CatalogLaborSearchItem) {
    setStagedLineItem({
      type: 'LABOR',
      itemNo: operation.code,
      description: operation.description,
      ...stagedLaborPrice(operation),
      label: `${operation.code} · ${operation.description}`,
      laborOperationId: operation.id,
      ...stagedLaborTime(operation),
    })
    void resolveStagedLabor(operation)
    setSearchQuery(`${operation.code} · ${operation.description}`)
    setDebouncedSearchQuery('')
    resetQty(stagedLaborQtyText(operation))
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function chooseLaborTime(candidate: LaborTimeCandidate) {
    setStagedLineItem((draft) => (draft ? { ...draft, ...chosenLaborTime(candidate) } : draft))
    if (!stagedLineItem?.isFixedPrice) resetQty(laborQtyText(candidate.standardHours))
  }

  function stagePart(part: CatalogPartSearchItem) {
    setStagedLineItem({
      type: 'PART',
      itemNo: part.supplierPartNumber,
      description: partBrandDescription(part.brand, part.description),
      unitPrice: part.retailPrice ?? 0,
      label: `${part.supplierPartNumber} · ${partBrandDescription(part.brand, part.description)}`,
      catalogItemId: part.catalogItemId ?? undefined,
      ...serverPricedDraft(part.catalogItemId),
    })
    void showStagedPartPrice(part.catalogItemId, laborContext, taskCostBearer, setStagedLineItem)
    setSearchQuery(`${part.supplierPartNumber} · ${partBrandDescription(part.brand, part.description)}`)
    setDebouncedSearchQuery('')
    resetQty()
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function stageStandardFee(fee: AvailableStandardFee) {
    setStagedLineItem(standardFeeDraft(fee))
    setSearchQuery(fee.name)
    setDebouncedSearchQuery('')
    resetQty()
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function stageFreeText(type: WorkshopLineItemType) {
    const text = searchQuery.trim()
    if (!text) return
    const draft = buildFreeTextDraft(type, text)
    setStagedLineItem(draft)
    setSearchQuery(text)
    setDebouncedSearchQuery('')
    resetQty()
    freeTextPrice.start()
  }

  function stageFromKeyboard() {
    const firstLabor = laborSuggestions[0]
    if (firstLabor) {
      stageLaborOperation(firstLabor)
      return
    }
    const firstPart = partSuggestions[0]
    if (firstPart) {
      stagePart(firstPart)
      return
    }
    const firstFee = feeSuggestions[0]
    if (firstFee) stageStandardFee(firstFee)
  }

  function confirmStagedItem() {
    if (readOnly || !stagedLineItem || addDisabledReason) return
    const safeQty = validateQty()
    if (safeQty === null) return
    const unitPrice = freeTextPrice.resolve(stagedLineItem)
    if (unitPrice === null) return

    addOrMergeLineItem({
      id: `li-${taskId}-${lineItems.length + 1}`,
      type: stagedLineItem.type,
      itemNo: stagedLineItem.itemNo,
      description: stagedLineItem.description,
      qty: safeQty,
      unitPrice,
      catalogItemId: stagedLineItem.catalogItemId ?? null,
      ...stagedPriceFields(stagedLineItem),
      ...standardFeeLineFields(stagedLineItem),
      ...buildLaborMetadata(stagedLineItem, safeQty, stagedLaborInternalCostRate),
    })
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (stagedLineItem) {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
      return
    }
    if (!isSuggestionStateReady) return
    stageFromKeyboard()
  }

  function handleQtyKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    confirmStagedItem()
  }

  const {
    updateLineItemQuantity,
    updateLineItemUnitPrice,
    updateLineItemDiscount,
    updateLineItemVat,
    updateLaborActualHours,
    removeLineItem,
  } =
    useLineItemUpdates({ lineItems, readOnly, onLineItemsChange })
  const { linePendingReturnRemove, closeReturnRemove, handleRemoveLineItem, confirmReturnRemove } =
    useStagedLineRemove(lineItems, removeLineItem, onLineItemsChange)
  const onOrderRemoval = useOnOrderPartLineRemoval(lineItems, !readOnly)

  const normalizedSearchQuery = searchQuery.trim()
  const showSuggestions = !stagedLineItem && normalizedSearchQuery.length >= 2
  const hasResults = [laborSuggestions, partSuggestions, feeSuggestions].some((group) => group.length > 0)
  const isSuggestionStateReady =
    normalizedSearchQuery.length >= 2 &&
    debouncedSearchQuery === normalizedSearchQuery &&
    !isSearchingCatalog &&
    hasResults
  const isStagedLaborMetadataLoading = isStagedLaborLoading(stagedLineItem, isFetchingStagedLaborOperation)
  const addDisabledReason = resolveAddDisabledReason(isStagedLaborMetadataLoading, stagedLineItem, freeTextPrice.missingRate, tw)
  const visibleLineItems = withoutCancelledLineItems(lineItems)
  const partsSubtotal = sumLineItems(visibleLineItems, 'PART')
  const feesSubtotal = sumLineItems(visibleLineItems, 'FEE')
  const laborSubtotal = sumLineItems(visibleLineItems, 'LABOR')
  const taskTotal = partsSubtotal + feesSubtotal + laborSubtotal

  return (
    <div className='@container/lineedit space-y-4' data-workshop-task-editor={taskId}>
      {!readOnly && (
        <div className='border rounded-xl bg-muted/40 px-3 py-2'>
          <div className='grid grid-cols-[1fr_70px_auto] gap-2 @max-[26rem]/lineedit:grid-cols-[1fr_auto]'>
            <div className='relative @max-[26rem]/lineedit:col-span-2'>
              <Input
                ref={itemInputRef}
                value={searchQuery}
                onChange={(event) => {
                  if (stagedLineItem) {
                    setStagedLineItem(null)
                  }
                  setSearchQuery(event.target.value)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={tw('taskLineEditor.searchPlaceholder')}
                aria-label={tw('taskLineEditor.searchPlaceholder')}
                className='h-8 text-xs'
              />
              {showSuggestions && (
                <SuggestionList
                  tw={tw}
                  isSearchingCatalog={isSearchingCatalog}
                  hasResults={hasResults}
                  laborSuggestions={laborSuggestions}
                  partSuggestions={partSuggestions}
                  feeSuggestions={feeSuggestions}
                  searchText={normalizedSearchQuery}
                  onFreeText={stageFreeText}
                  onLabor={stageLaborOperation}
                  onPart={stagePart}
                  onFee={stageStandardFee}
                />
              )}
            </div>
            <Input
              ref={qtyInputRef}
              {...qtyInputProps}
              onKeyDown={handleQtyKeyDown}
              aria-label={tw(freeTextPrice.qtyKeys.aria)}
              inputMode='decimal'
              placeholder={tw(freeTextPrice.qtyKeys.placeholder)}
              className='h-8 text-xs text-right'
              disabled={!stagedLineItem}
            />
            <Button
              type='button'
              size='sm'
              className='h-8 px-3 text-xs aria-disabled:pointer-events-none aria-disabled:bg-primary/50 focus-visible:ring-2 focus-visible:ring-offset-2 scroll-mb-[calc(var(--sticky-bottom-chrome-h)+var(--phone-nav-h,0px)+3rem)]'
              onClick={confirmStagedItem}
              aria-disabled={!!addDisabledReason}
              aria-describedby={disabledReasonDescribedBy(ADD_REASON_ID, addDisabledReason)}
            >
              {tw('taskLineEditor.add')}
            </Button>
          </div>
          {stagedLineItem?.isFreeText && <QuickEntryPrice price={freeTextPrice} inputRef={freeTextPriceRef} onAdd={confirmStagedItem} />}
          <QuickEntryStatus
            qtyError={newQtyError}
            addDisabledReason={addDisabledReason}
            stagedLabel={stagedLineItem?.label ?? null}
          />
          <LaborTimeChoice draft={stagedLineItem} onChoose={chooseLaborTime} />
          <StagedLaborHint draft={freeTextPrice.hintDraft} />
          <StagedPartPrice draft={stagedLineItem} />
        </div>
      )}

      <div className='border rounded-xl overflow-hidden'>
        <div className='max-h-[420px] overflow-auto'>
          <Table className={LINE_TABLE_STACKED}>
            <TableHeader className={`sticky top-0 bg-background z-10 ${LINE_HEAD_STACKED}`}>
              <TableRow className='hover:bg-transparent'>
                <TableHead className='w-[84px] px-2 text-xs'>{tw('taskLineEditor.colType')}</TableHead>
                <TableHead className='px-2 text-xs'>{tw('taskLineEditor.colItemNo')}</TableHead>
                <TableHead className='px-2 text-xs'>{tw('taskLineEditor.colDescription')}</TableHead>
                <TableHead className='w-[80px] px-2 text-xs'>{tw('taskLineEditor.colQty')}</TableHead>
                <TableHead className='w-[112px] px-2 text-xs'>{tw('taskLineEditor.colUnitPrice')}</TableHead>
                {!readOnly && <TableHead className='w-[48px] px-2 text-xs' />}
              </TableRow>
            </TableHeader>
            <TableBody className={LINE_BODY_STACKED}>
              {visibleLineItems.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={readOnly ? 5 : 6}
                    className='py-6 text-center text-sm text-muted-foreground'
                  >
                    {tw('taskLineEditor.empty')}
                  </TableCell>
                </TableRow>
              )}
              {visibleLineItems.map((item) => (
                <TaskLineItemRow
                  key={item.id}
                  item={item}
                  highlightedRowId={highlightedRowId}
                  poppedQtyRowId={poppedQtyRowId}
                  readOnly={readOnly}
                  workshopOrderId={workshopOrderId}
                  taskId={taskId}
                  lineError={lineError}
                  tw={tw}
                  removeLineItem={(id) => onOrderRemoval.remove(id, () => handleRemoveLineItem(id))}
                  updateLaborActualHours={updateLaborActualHours}
                  updateLineItemQuantity={updateLineItemQuantity}
                  updateLineItemUnitPrice={updateLineItemUnitPrice}
                  updateLineItemDiscount={updateLineItemDiscount}
                  updateLineItemVat={updateLineItemVat}
                />
              ))}
            </TableBody>
          </Table>
        </div>
        <LineItemTableError taskId={taskId} />
      </div>

      <div className='grid grid-cols-2 gap-2 md:grid-cols-4'>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Package className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.partsSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(partsSubtotal)}</div>
        </div>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Clock3 className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.laborSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(laborSubtotal)}</div>
        </div>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Receipt className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.feesSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(feesSubtotal)}</div>
        </div>
        <div className='rounded-xl border border-primary/20 bg-primary/10 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-primary/80'>
            <CircleDollarSign className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.taskTotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-semibold text-primary'>{formatCurrency(taskTotal)}</div>
        </div>
      </div>

      <StagedLineRemoveDialog line={linePendingReturnRemove} onClose={closeReturnRemove} onConfirm={confirmReturnRemove} />
      <OnOrderRemoveDialog {...onOrderRemoval.dialog} />
    </div>
  )
}
