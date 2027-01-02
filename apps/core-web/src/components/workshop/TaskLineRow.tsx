import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Copy, Gift, Package, Receipt, SlidersHorizontal, Trash2, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PartLineStock } from '@/api/part-supply'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { useUndoIssueWorkshopPartLine } from '@/api/workshop-part-lines'
import type { CostBearer, WorkshopLineItemType } from '@/api/types'
import { DocumentMoreMenu, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import {
  CardLabel,
  LINE_MENU_TRIGGER,
  LINE_NUMBER,
  LINE_NUMBER_INSET,
  LINE_ROW,
  LINE_TEXT,
  LineUnit,
} from '@/components/document/document-line-layout'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { PriceNote } from '@/components/parts/PriceNote'
import { canReplaceWithSuccessor } from '@/features/workshop/replace-with-successor'
import { PartSuccessorNotice } from './PartSuccessorNotice'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { changedRowTone, efficiencyTone, missingValueTone, partStateTone } from '@/components/status/tones'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { PartShortage } from '@/features/part-supply/PartShortage'
import { FinishedOrderPartNote } from '@/features/workshop/components/FinishedOrderPartNote'
import { PartBlockerList, PartStepButton } from '@/features/workshop/components/PartBlockerList'
import { UndoIssueBinDialog } from '@/features/workshop/components/UndoIssueBinDialog'
import { partBlockerAction, partBlockerLabel } from '@/features/workshop/part-blockers'
import { runUndoIssue } from '@/features/workshop/run-part-line-action'
import { formatNumber } from '@/lib/format'
import { useUnitLabel } from '@/lib/inventory-unit'
import { motionDurationClass } from '@/lib/motion-tokens'
import { stripLeadingNoBrand } from '@/lib/part-line-text'
import { cn, formatCurrency } from '@/lib/utils'
import { CoreLineControls } from './CoreLineControls'
import { DeductionLineDetails } from './DeductionLineDetails'
import { laborStandardHours } from './labor-resolution'
import { LaborTimeSourceBadge } from './LaborTimeChoice'
import type { LineBearerPatch } from './line-cost-split'
import { LineBearerMark, LineCostBearerField } from './LineCostBearerField'
import type { LineDiscountPatch } from './line-discount'
import { LineDiscountField } from './LineDiscountField'
import { LineNumberInput } from './LineNumberInput'
import { hasNoPrice, LinePriceHint } from './LinePriceHint'
import { LineVatField, type LineVat } from './LineVatField'
import { RequestedTextNote } from './RequestedTextNote'
import { StandardFeeAutoBadge } from './standard-fee-lines'
import { formatLineNumberTwoDecimals } from './line-number-input'
import { taskLineNet } from './task-line-item-edits'
import type { LineArrangement } from './use-line-arrangement'
import { LineFitmentNote } from './LineFitmentNote'
import type { LineMarks } from './use-line-marks'
import type { TaskLineItem } from './TaskLineItemEditor'
import type { useLineItemFieldError } from './useLineItemFieldError'

/** Type, description, quantity, unit price, state, net total, menu. The literals are for Tailwind. */
export const TASK_LINE_COLUMNS =
  '@min-[30rem]:grid-cols-[6rem_6rem_minmax(0,1fr)_6rem] line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_9rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_9rem_5.5rem_2rem]'

const TYPE_ICON = { LABOR: Wrench, PART: Package, FEE: Receipt }
const HOURS_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 }

/** Row name for accessible labels: the description, else the item number. */
function lineName(item: TaskLineItem): string {
  return item.description || item.itemNo
}

export interface TaskLineUpdates {
  onRemove: (id: string) => void
  onDescription: (id: string, description: string) => void
  onQuantity: (id: string, qty: number) => void
  /** The typed quantity while a question about it is open. */
  pendingQuantity: (id: string) => number | undefined
  onUnitPrice: (id: string, price: number) => void
  onDiscount: (id: string, patch: LineDiscountPatch) => void
  onVat: (id: string, vat: LineVat) => void
  onActualHours: (id: string, hours: number | null) => void
  onBearer: (id: string, patch: LineBearerPatch) => void
}

interface TaskLineRowProps {
  item: TaskLineItem
  readOnly: boolean
  orderId: string
  taskId: string
  /** Payer of the task; a line without its own follows it. */
  taskCostBearer: CostBearer
  lineError: ReturnType<typeof useLineItemFieldError>
  updates: TaskLineUpdates
  /** AUT-4061: copy and move of this line. */
  arrangement: LineArrangement
  /** AUT-4775: free of charge and fitment check of this line. */
  marks: LineMarks
  /** The quantity was just raised by adding the same line again. */
  merged: boolean
  /** The lines of the task have different VAT rates, so each one says its own. */
  mixedVat: boolean
  /** The work is finished: a part without a stock step counts as fitted. */
  taskDone?: boolean
}

type CellProps = Pick<TaskLineRowProps, 'item' | 'readOnly' | 'lineError' | 'updates'>

function TypeMark({ type }: { type: WorkshopLineItemType }) {
  const Icon = TYPE_ICON[type]
  return <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
}

function isFreeText({ type, catalogItemId, laborOperationId }: TaskLineItem): boolean {
  return (type === 'PART' && !catalogItemId) || (type === 'LABOR' && !laborOperationId)
}

/** The discount of the line, in percent or as a net amount. */
function DiscountMark({ item: { lineDiscountPercent: percent, lineDiscountAmount: amount } }: { item: TaskLineItem }) {
  const { t } = useTranslation('workshop')
  if (amount) return <span>{t('taskLineEditor.discountAmountValue', { amount: formatCurrency(amount) })}</span>
  return percent ? <span>{t('taskLineEditor.discountValue', { percent: formatNumber(percent) })}</span> : null
}

/** The text of the line, as it is printed; a click changes it (AUT-4061). */
function LineDescription({ item, readOnly, open, onSave }: { item: TaskLineItem; readOnly: boolean; open: boolean; onSave: TaskLineUpdates['onDescription'] }) {
  const { t } = useTranslation('workshop')
  const shown = stripLeadingNoBrand(item.description) || item.itemNo
  const clamp = cn('min-w-0', !open && 'line-table:line-clamp-1 line-table:break-all')
  if (readOnly) return <span className={clamp} title={lineName(item)}>{shown}</span>
  return (
    <div className="min-w-0 flex-1">
      <InlineEdit
        value={item.description || item.itemNo}
        formatDisplay={() => shown}
        onSave={(description) => onSave(item.id, description)}
        ariaLabel={t('taskLineEditor.descriptionAria', { name: lineName(item) })}
        className="min-h-6 py-0 font-medium max-md:min-h-11 pointer-coarse:min-h-11"
        displayClassName={cn('font-medium', !open && 'line-table:line-clamp-1 line-table:break-all')}
      />
    </div>
  )
}

/** A free line says "kostenlos" in its total, so it names no fixed price. */
function fixedPriceMark(item: TaskLineItem, t: TFunction<'workshop'>): ReactNode {
  if (!item.isFixedPrice || item.isFreeOfCharge) return null
  return <span key="fixed">{t(item.unitPrice === 0 ? 'taskLineEditor.freeOfCharge' : 'taskLineEditor.fixedPrice')}</span>
}

/** The text starts with the part number already, with or without the brand before it. */
function namesItemNo(description: string, itemNo: string): boolean {
  const withoutBrand = description.split(' · ').slice(1).join(' · ')
  return [description, withoutBrand].some((text) => text === itemNo || text.startsWith(`${itemNo} `))
}

/** Number once and what kind of line it is, on one line below the description. */
function LineMeta({ item, mixedVat, taskCostBearer, onEnterPrice }: Pick<TaskLineRowProps, 'item' | 'mixedVat' | 'taskCostBearer'> & { onEnterPrice?: () => void }) {
  const { t } = useTranslation('workshop')
  const description = stripLeadingNoBrand(item.description)
  const showVat = item.taxRate !== undefined && (mixedVat || item.taxRate === 0)
  const marks: ReactNode[] = [
    item.itemNo && !namesItemNo(description, item.itemNo) ? <span key="no" className="[overflow-wrap:anywhere]">{item.itemNo}</span> : null,
    isFreeText(item) ? <span key="free">{t('taskLineEditor.freeText')}</span> : null,
    fixedPriceMark(item, t),
    <DiscountMark key="discount" item={item} />,
    showVat ? <span key="vat">{t('taskLineEditor.vatLabel')} {formatNumber(item.taxRate ?? 0)} %{item.taxReason ? ` · ${item.taxReason}` : ''}</span> : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground empty:hidden">
      {marks}
      <LineBearerMark item={item} taskBearer={taskCostBearer} />
      <StandardFeeAutoBadge auto={item.standardFeeAuto} />
      {onEnterPrice && hasNoPrice(item) ? (
        <button
          type="button"
          className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          aria-label={t('taskLineEditor.enterPriceAria', { name: lineName(item) })}
          data-action-exempt="ui-state"
          onClick={onEnterPrice}
        >
          <LinePriceHint line={item} />
        </button>
      ) : (
        <LinePriceHint line={item} />
      )}
    </div>
  )
}

/** What the reader must not miss; an ordinary line has none of it. */
function LineNotes({ item }: { item: TaskLineItem }) {
  return (
    <>
      <RequestedTextNote requestedText={item.requestedText} description={item.description} />
      <ReplacedPartNote replacesItemNo={item.replacesItemNo} listPrice={item.replacementListPrice} unitPrice={item.unitPrice} />
      <DeductionLineDetails item={item} />
      <LineSupplyInfo lineId={item.id} />
    </>
  )
}

/** A part still to be picked, which a finished order does not allow. */
function NotPickedNote({ item, readOnly, orderId, taskId }: Pick<TaskLineRowProps, 'item' | 'readOnly' | 'orderId' | 'taskId'>) {
  if (readOnly || item.type !== 'PART' || !item.blocksCompletion || partBlockerAction(item) !== 'PICK') return null
  return <FinishedOrderPartNote orderId={orderId} taskId={taskId} />
}

/** AUT-4058: a superseded part says so, with the successor's stock. */
function LineSuccessor({ item, readOnly, orderId }: Pick<TaskLineRowProps, 'item' | 'readOnly' | 'orderId'>) {
  const supply = usePartSupplyState()
  if (item.type !== 'PART' || !item.catalogItemId) return null
  const ordered = (supply?.lines.get(item.id)?.orders.length ?? 0) > 0
  return (
    <PartSuccessorNotice
      orderId={orderId}
      lineId={item.id}
      catalogItemId={item.catalogItemId}
      replaceable={!readOnly && !ordered && canReplaceWithSuccessor(item)}
      lineName={lineName(item)}
    />
  )
}

/** "Std." for labor by time, the unit of the part ("Stk." without one); a fee or a fixed price counts nothing. */
function useLineUnit(item: TaskLineItem): { unit: string; hours: boolean } {
  const { t } = useTranslation('workshop')
  const unitLabel = useUnitLabel()
  const hours = item.type === 'LABOR' && !item.isFixedPrice
  if (hours) return { unit: t('taskLineEditor.hoursUnit'), hours }
  return { unit: item.type === 'PART' ? unitLabel(item.unit) : '', hours }
}

function QuantityCell({ item, readOnly, lineError, updates, merged }: CellProps & { merged: boolean }) {
  const { t } = useTranslation('workshop')
  const { unit, hours } = useLineUnit(item)
  if (readOnly) {
    return (
      <span className={cn(LINE_TEXT, 'gap-1 tabular-nums line-table:justify-end')}>
        {hours ? formatLineNumberTwoDecimals(item.qty) : formatNumber(item.qty)}
        <LineUnit>{unit}</LineUnit>
      </span>
    )
  }
  return (
    <div className={cn('flex origin-center items-center gap-1', merged && 'animate-quantity-pop-slow motion-reduce:animate-none')}>
      <div className="min-w-0 flex-1">
        <LineNumberInput
          key={`${item.id}-${item.qty}`}
          kind="qty"
          value={item.qty}
          twoDecimals={hours}
          ariaLabel={t('taskLineEditor.quantityAria', { name: lineName(item) })}
          onCommit={(qty) => qty !== null && updates.onQuantity(item.id, qty)}
          serverError={lineError.fieldError(item.id, 'qty')}
          refusedValue={updates.pendingQuantity(item.id) ?? lineError.refusedValue(item.id, 'qty')}
          onRevert={lineError.dismiss}
        />
      </div>
      <LineUnit>{unit}</LineUnit>
    </div>
  )
}

function PriceCell({ item, readOnly, lineError, updates }: CellProps) {
  const { t } = useTranslation('workshop')
  if (readOnly) {
    const price = item.isFreeOfCharge ? t('taskLineEditor.lineFree') : formatCurrency(item.unitPrice)
    return <span className={cn(LINE_TEXT, 'tabular-nums line-table:justify-end')}>{price}</span>
  }
  return (
    <LineNumberInput
      key={`${item.id}-${item.unitPrice}`}
      kind="price"
      value={item.unitPrice}
      ariaLabel={t('taskLineEditor.unitPriceAria', { name: lineName(item) })}
      className={cn(hasNoPrice(item) && missingValueTone)}
      onCommit={(price) => price !== null && updates.onUnitPrice(item.id, price)}
      serverError={lineError.fieldError(item.id, 'unitPrice')}
      refusedValue={lineError.refusedValue(item.id, 'unitPrice')}
      onRevert={lineError.dismiss}
    />
  )
}

/** Worked and planned hours of a labor line; over the planned time in yellow. */
function LaborState({ item, readOnly, lineError, updates }: CellProps) {
  const { t } = useTranslation('workshop')
  const standard = laborStandardHours(item) ?? 0
  const over = standard > 0 && (item.actualHours ?? 0) > standard
  const planned = standard > 0 ? formatNumber(standard, HOURS_FORMAT) : '–'
  if (readOnly) {
    const hours = { actual: item.actualHours == null ? '–' : formatNumber(item.actualHours, HOURS_FORMAT), standard: planned }
    return <span className={cn(LINE_TEXT, 'tabular-nums', over && 'font-medium text-warning')}>{t('taskLineEditor.actualPair', hours)}</span>
  }
  return (
    <div className={cn('flex items-center gap-1.5', over && 'text-warning')}>
      <div className="w-16 shrink-0">
        <LineNumberInput
          key={`${item.id}-${item.actualHours ?? 'none'}`}
          kind="hours"
          value={item.actualHours ?? null}
          ariaLabel={`${t('taskLineEditor.actualHoursAria')}: ${lineName(item)}`}
          className="line-quiet:border-input"
          onCommit={(hours) => updates.onActualHours(item.id, hours)}
          serverError={lineError.fieldError(item.id, 'actualHours')}
          refusedValue={lineError.refusedValue(item.id, 'actualHours')}
          onRevert={lineError.dismiss}
        />
      </div>
      <span className="whitespace-nowrap tabular-nums">{t('taskLineEditor.actualOf', { hours: planned })}</span>
    </div>
  )
}

function stockWord({ state, missingQty }: PartLineStock, t: TFunction<['workshop', 'enums']>): { text: string; look: string } {
  if (state === 'RESERVED') return { text: t('workshop:taskLineEditor.partReserved'), look: 'text-info' }
  const key = state === 'PARTIAL' ? 'workshop:taskLineEditor.partPartial' : 'workshop:taskLineEditor.partShort'
  return { text: t(key, { qty: formatNumber(missingQty) }), look: 'text-warning' }
}

/** What the stock of the site says about a part nobody has ordered. */
function siteWord(item: TaskLineItem, stock: PartLineStock | undefined, missing: ReadonlySet<string>, t: TFunction<['workshop', 'enums']>): { text: string; look: string } | null {
  if (stock) return stockWord(stock, t)
  if (missing.has(item.id)) return { text: t('workshop:taskLineEditor.partMissing'), look: 'text-warning' }
  return item.catalogItemId ? { text: t('workshop:taskLineEditor.partInStock'), look: 'text-info' } : null
}

/** An open part says why it is open, as far as the site knows. */
function usePartSupplyWord(item: TaskLineItem): { text: string; look: string } | null {
  const { t } = useTranslation(['workshop', 'enums'])
  const supply = usePartSupplyState()
  if (item.partExecutionStatus !== 'REQUESTED' && item.partExecutionStatus !== 'PENDING_PICK') return null
  if ((supply?.lines.get(item.id)?.orders.length ?? 0) > 0) return { text: t('workshop:taskLineEditor.partOrdered'), look: 'text-info' }
  return supply?.missingLineIds ? siteWord(item, supply.stock.get(item.id), supply.missingLineIds, t) : null
}

function StateDot() {
  return <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
}

function isPartState(status: string | null | undefined): status is keyof typeof partStateTone {
  return Boolean(status) && status! in partStateTone
}

/** Where the part is; a staged one is taken from here, for any other open step the word opens the details. */
function PartState({ item, readOnly, orderId, taskId, taskDone, onShowDetails }: Pick<TaskLineRowProps, 'item' | 'readOnly' | 'orderId' | 'taskId' | 'taskDone'> & { onShowDetails: () => void }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const status = item.partExecutionStatus
  const word = usePartSupplyWord(item)
  if (!isPartState(status) && taskDone) {
    return <span className={cn(LINE_TEXT, 'gap-1.5 font-medium', partStateTone.CONSUMED)}><StateDot />{t('enums:status.CONSUMED')}</span>
  }
  if (!isPartState(status)) return <span className={cn(LINE_TEXT, 'hidden text-muted-foreground line-table:flex')}>–</span>
  const label = word?.text ?? t(`enums:status.${status}`)
  const look = cn('gap-1.5 text-left font-medium', word?.look ?? partStateTone[status])
  if (readOnly || !item.blocksCompletion) return <span className={cn(LINE_TEXT, look)}><StateDot />{label}</span>
  if (partBlockerAction(item) === 'ISSUE') {
    return (
      <PartStepButton
        orderId={orderId}
        taskId={taskId}
        line={item}
        className="h-11 px-2.5 line-table:pointer-fine:h-8 line-table:pointer-fine:text-xs"
      />
    )
  }
  return (
    <button
      type="button"
      className={cn(LINE_TEXT, look, 'rounded-sm underline decoration-dotted underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
      aria-label={t('workshop:taskLineEditor.nextStepAria', { status: label, name: lineName(item) })}
      data-action-exempt="ui-state"
      onClick={onShowDetails}
    >
      <StateDot />
      {label}
    </button>
  )
}

/** Not on a finished order: there a lower quantity returns the parts (AUT-4827). */
function ConsumedPartUndoButton({ item, orderId, taskId }: { item: TaskLineItem; orderId: string; taskId: string }) {
  const { t } = useTranslation('workshop')
  const undoIssue = useUndoIssueWorkshopPartLine()
  const { data: order } = useQuery(workshopOrderDetailQueryOptions(orderId))
  const [needsBin, setNeedsBin] = useState(false)
  if (order?.status === 'COMPLETED') return null
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={SIDE_ACTION}
        disabled={undoIssue.isPending}
        data-action-id={ENTITY_ACTION_IDS.workshopPartLineUndoIssue}
        aria-label={t('partBlockers.undoIssueAria', { label: partBlockerLabel(item) })}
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
      {needsBin && <UndoIssueBinDialog orderId={orderId} taskId={taskId} line={item} onClose={() => setNeedsBin(false)} />}
    </div>
  )
}

/** Next step of a part that blocks completing the task, and undoing an issue. */
function PartSteps({ item, orderId, taskId }: { item: TaskLineItem; orderId: string; taskId: string }) {
  if (item.type !== 'PART') return null
  // A partly issued line is not CONSUMED yet, but it can only be reduced or removed after undoing the issue.
  return (
    <>
      {(item.consumedQty ?? 0) > 0 && <ConsumedPartUndoButton item={item} orderId={orderId} taskId={taskId} />}
      {item.blocksCompletion && <PartBlockerList orderId={orderId} taskId={taskId} lines={[item]} inLine />}
    </>
  )
}

function Efficiency({ item }: { item: TaskLineItem }) {
  const { t } = useTranslation('workshop')
  const standard = laborStandardHours(item)
  if (standard == null || !item.actualHours) return null
  const ratio = standard / item.actualHours
  return (
    <Badge variant="outline" className={cn('text-xs', ratio >= 1 ? efficiencyTone.good : efficiencyTone.low)}>
      {t('taskLineEditor.efficiency', { ratio: formatNumber(ratio, HOURS_FORMAT) })}
    </Badge>
  )
}

/** What is needed now and then: discount, VAT, price group, core charge, time source, and the steps of the part. */
function LineDetails({ item, readOnly, orderId, taskId, taskCostBearer, updates, open, onOpen }: Pick<TaskLineRowProps, 'item' | 'readOnly' | 'orderId' | 'taskId' | 'taskCostBearer' | 'updates'> & { open: boolean; onOpen: () => void }) {
  const isPart = item.type === 'PART'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {isPart ? <PriceNote groupCode={item.priceSource === 'MANUAL' ? null : item.priceGroupCode} ruleName={item.priceRuleName} /> : null}
        {!readOnly && !item.deductionReason ? (
          <LineDiscountField
            percent={item.lineDiscountPercent ?? 0}
            amount={item.lineDiscountAmount ?? 0}
            lineAmount={item.qty * item.unitPrice}
            lineName={lineName(item)}
            onCommit={(patch) => updates.onDiscount(item.id, patch)}
          />
        ) : null}
        <LineVatField
          taxRate={item.taxRate}
          taxReason={item.taxReason}
          lineName={lineName(item)}
          readOnly={readOnly}
          onChange={(vat) => updates.onVat(item.id, vat)}
        />
        {item.type === 'LABOR' ? (
          <>
            <LaborTimeSourceBadge source={item.standardTimeSource} />
            <Efficiency item={item} />
          </>
        ) : null}
      </div>
      {open && !readOnly ? (
        <LineCostBearerField
          item={item}
          taskBearer={taskCostBearer}
          lineName={lineName(item)}
          onChange={(patch) => updates.onBearer(item.id, patch)}
        />
      ) : null}
      <div className="flex flex-wrap items-start gap-2 empty:hidden">
        {readOnly ? null : <PartSteps item={item} orderId={orderId} taskId={taskId} />}
        <CoreLineControls item={item} readOnly={readOnly} orderId={orderId} taskId={taskId} onOpen={onOpen} />
      </div>
    </div>
  )
}

function arrangementEntries(id: string, arrangement: LineArrangement, t: TFunction<'workshop'>): MenuEntry[] {
  const entry = (key: 'copy' | 'moveUp' | 'moveDown', icon: MenuEntry['icon'], enabled: boolean, run: () => void): MenuEntry => ({
    id: `line-${key}-${id}`,
    label: t(`taskLineEditor.${key}`),
    icon,
    disabled: !enabled,
    danger: false,
    run,
  })
  return [
    entry('copy', Copy, arrangement.canCopy, arrangement.copy),
    entry('moveUp', ArrowUp, arrangement.canMoveUp, () => arrangement.move('up')),
    entry('moveDown', ArrowDown, arrangement.canMoveDown, () => arrangement.move('down')),
  ]
}

/** AUT-4775: labor and parts only. */
function freeEntries(item: TaskLineItem, marks: LineMarks, t: TFunction<'workshop'>): MenuEntry[] {
  if (item.type === 'FEE') return []
  return [
    {
      id: `line-free-${item.id}`,
      label: t(item.isFreeOfCharge ? 'taskLineEditor.removeFree' : 'taskLineEditor.markFree'),
      icon: Gift,
      disabled: !marks.canToggleFree,
      danger: false,
      run: marks.toggleFree,
    },
  ]
}

function useLineMenu({ item, readOnly, open, toggle, remove, arrangement, marks }: { item: TaskLineItem; readOnly: boolean; open: boolean; toggle: () => void; remove: () => void; arrangement: LineArrangement; marks: LineMarks }): MenuEntry[] {
  const { t } = useTranslation('workshop')
  const details: MenuEntry = {
    id: `line-details-${item.id}`,
    label: t(open ? 'taskLineEditor.hideDetails' : 'taskLineEditor.showDetails'),
    icon: SlidersHorizontal,
    disabled: false,
    danger: false,
    run: toggle,
  }
  const removal: MenuEntry = {
    id: `line-remove-${item.id}`,
    label: t('taskLineEditor.removeLine'),
    icon: Trash2,
    disabled: false,
    danger: true,
    run: remove,
  }
  return readOnly ? [details] : [details, ...freeEntries(item, marks, t), ...arrangementEntries(item.id, arrangement, t), removal]
}

/** The cell of the unit price, and the step that puts the cursor into its field. */
function usePriceEntry() {
  const ref = useRef<HTMLDivElement>(null)
  const enter = () => {
    const field = ref.current?.querySelector('input')
    field?.focus()
    field?.select()
  }
  return [ref, enter] as const
}

/** Actual hours of labor, whereabouts of a part; a fee has neither. */
function LineState({ onShowDetails, lineError, updates, ...line }: Pick<TaskLineRowProps, 'item' | 'readOnly' | 'orderId' | 'taskId' | 'taskDone' | 'lineError' | 'updates'> & { onShowDetails: () => void }) {
  const { t } = useTranslation('workshop')
  if (line.item.type === 'PART') return <PartState {...line} onShowDetails={onShowDetails} />
  if (line.item.type !== 'LABOR') return null
  return (
    <>
      <CardLabel>{t('taskList.columns.hours')}</CardLabel>
      <LaborState item={line.item} readOnly={line.readOnly} lineError={lineError} updates={updates} />
    </>
  )
}

/** One labor, part or fee of a task on the line grid of the documents: a table row, or a card in a narrow container. */
export function TaskLineRow({ merged, mixedVat, arrangement, marks, ...line }: TaskLineRowProps) {
  const { t } = useTranslation('workshop')
  const { item, readOnly, lineError, updates } = line
  const detailsId = useId()
  const [open, setOpen] = useState(false)
  const show = useCallback(() => setOpen(true), [])
  const [priceRef, enterPrice] = usePriceEntry()
  const menu = useLineMenu({ item, readOnly, open, toggle: () => setOpen((shown) => !shown), remove: () => updates.onRemove(item.id), arrangement, marks })
  // Amount of a deduction is changed by removing and adding it again.
  const cell = { item, lineError, updates, readOnly: readOnly || Boolean(item.deductionReason) }
  return (
    <div
      role="row"
      data-line-item-id={item.id}
      tabIndex={-1}
      className={cn(LINE_ROW, TASK_LINE_COLUMNS, 'relative px-3 transition-colors last:border-b-0 focus:outline-none', motionDurationClass.overlay, merged && changedRowTone)}
    >
      <div role="cell" className={cn(LINE_TEXT, 'hidden line-table:flex')}>
        <TypeMark type={item.type} />
        <span className="sr-only">{t(`taskLineEditor.type.${item.type}`)}</span>
      </div>
      <div role="cell" className="col-span-3 min-w-0 pr-12 @min-[30rem]:col-span-4 line-table:col-span-1 line-table:py-1.5 line-table:pr-0">
        <div className="flex items-start gap-1.5 font-medium [overflow-wrap:anywhere]">
          <span className="mt-0.5 line-table:hidden"><TypeMark type={item.type} /></span>
          <LineDescription item={item} readOnly={readOnly} open={open} onSave={updates.onDescription} />
        </div>
        <LineMeta item={item} mixedVat={mixedVat} taskCostBearer={line.taskCostBearer} onEnterPrice={cell.readOnly ? undefined : enterPrice} />
        <LineNotes item={item} />
        <NotPickedNote item={item} readOnly={readOnly} orderId={line.orderId} taskId={line.taskId} />
        <LineFitmentNote item={item} readOnly={readOnly} marks={marks} name={lineName(item)} />
        {line.readOnly ? null : <PartShortage item={item} orderId={line.orderId} />}
        <LineSuccessor item={item} readOnly={readOnly} orderId={line.orderId} />
      </div>
      <div role="cell" className="min-w-0">
        <CardLabel>{t('taskLineEditor.colQty')}</CardLabel>
        <QuantityCell {...cell} merged={merged} />
      </div>
      <div role="cell" ref={priceRef} data-line-price className="min-w-0">
        <CardLabel>{t('taskLineEditor.colUnitPrice')}</CardLabel>
        <PriceCell {...cell} />
      </div>
      <div role="cell" className="order-1 col-span-3 min-w-0 empty:hidden @min-[30rem]:order-none @min-[30rem]:col-span-1 @min-[30rem]:self-end line-table:self-start line-table:pl-2 line-table:empty:block">
        <LineState {...line} onShowDetails={show} />
      </div>
      <div role="cell" className={cn(LINE_NUMBER, 'min-w-0 text-right')}>
        <CardLabel>{t('taskLineEditor.colTotal')}</CardLabel>
        <span className={cn(LINE_TEXT, 'justify-end font-semibold')} data-testid={`line-net-${item.id}`}>
          {item.isFreeOfCharge ? t('taskLineEditor.lineFree') : formatCurrency(taskLineNet(item))}
        </span>
      </div>
      <div role="cell" className="absolute right-1 top-2 line-table:static">
        <DocumentMoreMenu entries={menu} label={t('taskLineEditor.lineMenu', { name: lineName(item) })} triggerClassName={LINE_MENU_TRIGGER} />
      </div>
      <div id={detailsId} hidden={!open} className="order-2 col-span-full pb-2 line-table:order-none line-table:pl-7">
        <LineDetails {...line} open={open} onOpen={show} />
      </div>
    </div>
  )
}

/** Column headers; they only show in the table layout. */
export function TaskLineHeader() {
  const { t } = useTranslation('workshop')
  const head = 'min-w-0 truncate'
  return (
    <div
      role="row"
      className={cn('hidden gap-x-2 rounded-t-lg border-b bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground line-table:grid', TASK_LINE_COLUMNS)}
    >
      <div role="columnheader"><span className="sr-only">{t('taskLineEditor.colKind')}</span></div>
      <div role="columnheader" className={head}>{t('taskLineEditor.colDescription')}</div>
      <div role="columnheader" className={cn(head, LINE_NUMBER, LINE_NUMBER_INSET)}>{t('taskLineEditor.colQty')}</div>
      <div role="columnheader" className={cn(head, LINE_NUMBER, LINE_NUMBER_INSET)}>{t('taskLineEditor.colUnitPrice')}</div>
      <div role="columnheader" className={cn(head, 'pl-2')}>{t('taskLineEditor.colState')}</div>
      <div role="columnheader" className={cn(head, LINE_NUMBER)}>{t('taskLineEditor.colTotal')}</div>
      <div role="columnheader"><span className="sr-only">{t('taskLineEditor.colMenu')}</span></div>
    </div>
  )
}
