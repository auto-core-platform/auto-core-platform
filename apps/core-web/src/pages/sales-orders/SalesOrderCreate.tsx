import { useState, useEffect, useRef, type MouseEvent, type ReactNode, type RefObject, Fragment } from 'react'
import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useForm, useFieldArray } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { SalesOrderCoreLine } from './SalesOrderCoreLine'
import { coreInputsPayload, linkedLinesOf, type CoreOrder } from './sales-order-core-lines'
import { useCustomer } from '@/api/customers'
import { ArrowLeft } from 'lucide-react'
import { cn, formatCurrency } from '@/lib/utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { Customer, SalesOrderItem } from '@/api/types'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { LinePartFacts, LineStateCell } from './sales-order-line-cells'
import { PageHeader } from '@/components/layout/PageHeader'
import {
  calculateOrderDiscount,
  calculateOrderSubtotal,
  EMPTY_LINE_DISCOUNT,
  getLineErrors,
  lineDiscountPayload,
  lineAtGross,
  lineNetAmount,
  type SalesOrderForm,
} from './sales-order-form'
import { allowedRatesFor, hasMixedRates, summarizeTax } from './sales-order-tax'
import type { SalesOrderTotals } from './SalesOrderTotalsBar'
import { OrderTotalsFooter } from '@/components/sales/OrderTotalsFooter'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'
import type { PartSearchHandle } from './use-part-search-opening'
import { LineQuantityInput } from './LineQuantityInput'
import { lineQuantityId } from './sales-order-counter-entry'
import { useCounterEntry, type LineParts } from './useCounterEntry'
import { priceNoteFor, usePartLinePrices, type StoredPriceReasons } from './usePartLinePrices'
import { PriceNote, type PriceNoteProps } from '@/components/parts/PriceNote'
import { LaborLineMark } from './LaborLineMark'
import { PriceWarningNote } from './PriceWarningNote'
import { linePriceWarning, type CheckedLine, type PriceWarning } from './sales-order-price-warning'
import {
  CardLabel,
  LINE_COLUMNS,
  LINE_DISCOUNT_BELOW,
  LINE_DESCRIPTION,
  LINE_DISCOUNT_LABEL,
  LINE_FIELD,
  LINE_NUMBER,
  LINE_ROW,
  LINE_TEXT,
  LINE_TOTAL_BESIDE_STATE,
  LineHeaderRow,
  LineUnit,
  StickyTotals,
} from './sales-order-line-layout'
import { formatLineDecimal } from '@/lib/line-decimal'
import { useUnitLabel } from '@/lib/inventory-unit'
import type { PartStock } from './sales-order-stock'
import { useSalesOrderDraft } from './useSalesOrderDraft'
import { useSalesOrderCreateGuards } from './useSalesOrderCreateGuards'
import { OnOrderRemoveDialog } from '@/features/part-cancellations/OnOrderRemoveDialog'
import { SalesOrderPickedRemoveDialog } from './SalesOrderPickedRemoveDialog'
import { useSalesOrderOnOrderRemoval } from './useSalesOrderOnOrderRemoval'
import { useSalesOrderFinishAction, type SalesOrderLineRemoval } from './useSalesOrderLineActions'
import { SalesOrderLineMenu } from './SalesOrderLineMenu'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { useSalesOrderCreateHold } from './useSalesOrderCreateHold'
import { initialQuoteValidUntil } from './sales-quote'
import { SalesQuoteValidityField } from './SalesQuoteValidityField'
import { useSalesQuoteDraft } from './useSalesQuoteDraft'
import { SalesOrderSaveState } from './SalesOrderSaveState'
import { useSalesOrderRecipient } from './useSalesOrderRecipient'
import { SalesOrderRecipientFields } from './SalesOrderRecipientFields'
import { SalesOrderBulkDiscount } from './SalesOrderBulkDiscount'
import { tyreQuoteNote } from '@/features/tyre-storage/tyre-quote-link'

/** Detail-page extras of the lines card: stock already picked per stored line and the per-line reset. */
export type SalesOrderLinePicks = {
  storedItems: Record<string, SalesOrderItem>
  /** See `SalesOrderLineUndo`: removed lines of a stored order can be taken back. */
  keepsLineId: (lineId: string) => boolean
  onReleaseLine?: (itemId: string) => void
  onPickLine?: (itemId: string) => void
  /** False for a quote: nothing is set aside yet. */
  showState: boolean
}

type Lines = UseFieldArrayReturn<SalesOrderForm, 'items'>

/** Marks a typed price or discount as the user's own. */
type TypedOver = <T>(change: (value: T) => void) => (value: T) => void

function DiscountCell({
  form,
  index,
  typedOver,
  error,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  typedOver: TypedOver
  /** The message below the field, if the discount is not valid. */
  error: string | null
}) {
  const { t } = useTranslation('sales')
  const hasDiscount = String(form.watch(`items.${index}.line_discount_value`) ?? '').trim() !== ''
  return (
    <div role="cell" className={cn('group/discount col-span-3 min-w-0 line-table:pl-[7px] line-row:pl-0', LINE_DISCOUNT_BELOW)}>
      <CardLabel htmlFor={`line-${index}-discount`} className={LINE_DISCOUNT_LABEL}>{t('orders.create.columns.discount')}</CardLabel>
      <div className="flex gap-1 line-table:w-40 line-quiet:w-24 line-row:w-auto line-row:line-quiet:w-auto line-row:gap-0.5">
        <FormField
          control={form.control}
          name={`items.${index}.line_discount_value`}
          render={({ field }) => (
            <div className="w-full min-w-0">
              <LineDecimalInput
                {...field}
                kind="price"
                optional
                placeholder="–"
                value={field.value}
                onValueChange={typedOver(field.onChange)}
                id={`line-${index}-discount`}
                className={cn(LINE_FIELD, LINE_NUMBER, 'min-w-0')}
                aria-label={t('orders.create.discountValueAria', { index: index + 1 })}
                aria-invalid={Boolean(error)}
              />
            </div>
          )}
        />
        <FormField
          control={form.control}
          name={`items.${index}.line_discount_type`}
          render={({ field }) => (
            <select
              className={cn(
                mobileNativeSelectClass,
                LINE_FIELD,
                'line-table:w-14 line-table:shrink-0 line-quiet:w-7 line-quiet:appearance-none line-quiet:px-0 line-quiet:text-center',
                // Without a discount the cell reads "–"; the kind appears with the pointer or the focus.
                !hasDiscount && 'line-quiet:opacity-0 line-quiet:group-hover/discount:opacity-100 line-quiet:group-focus-within/discount:opacity-100',
              )}
              value={field.value ?? 'PERCENTAGE'}
              onChange={typedOver(field.onChange)}
              aria-label={t('orders.create.discountTypeAria', { index: index + 1 })}
            >
              <option value="PERCENTAGE">{t('orders.create.discountType.PERCENTAGE')}</option>
              <option value="FLAT_AMOUNT">{t('orders.create.discountType.FLAT_AMOUNT')}</option>
            </select>
          )}
        />
      </div>
      <LineError text={error} />
    </div>
  )
}

function EditableStateCell({
  form,
  index,
  picks,
  stock,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  picks: SalesOrderLinePicks
  stock?: PartStock
}) {
  const line = form.watch(`items.${index}`)
  const item = picks.storedItems[line.order_item_id ?? '']
  return (
    <LineStateCell
      item={item}
      line={{
        catalogItemId: line.catalog_item_id,
        hasPart: Boolean(line.catalog_item_id || item?.catalog_item),
        quantity: Number(line.quantity) || 0,
      }}
      stock={stock}
      className={LINE_TEXT}
      onPickLine={picks.onPickLine}
    />
  )
}

/** VAT rate of one line; shown only while the lines have different rates. */
function TaxCell({ form, index, rates }: { form: UseFormReturn<SalesOrderForm>; index: number; rates: readonly number[] }) {
  const { t } = useTranslation('sales')
  return (
    <div role="cell" className="min-w-0">
      <FormField
        control={form.control}
        name={`items.${index}.tax_rate`}
        render={({ field }) => (
          <>
            <CardLabel>{t('orders.create.columns.tax')}</CardLabel>
            <Select
              value={field.value === undefined ? '' : String(field.value)}
              onValueChange={(value) => field.onChange(Number(value))}
              disabled={rates.length === 0}
            >
              <SelectTrigger
                className={cn(LINE_FIELD, LINE_NUMBER, 'min-w-[5.5rem] line-table:min-w-0 line-table:justify-end line-table:gap-1 line-quiet:[&>svg]:hidden')}
                aria-label={t('orders.create.taxRateAria', { index: index + 1 })}
                data-testid={`sales-order-tax-rate-${index}`}
              >
                <SelectValue placeholder="–" />
              </SelectTrigger>
              <SelectContent>
                {rates.map((rate) => (
                  <SelectItem key={rate} value={String(rate)}>
                    {rate} %
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
      />
    </div>
  )
}

/** Below the description: part number, notes about the price, and what a replaced part was. */
function LineFacts({
  form,
  index,
  part,
  stock,
  item,
  priceNote,
  priceWarning,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  part?: LineParts[string]
  /** Only where no column says where the part stands. */
  stock?: PartStock
  item?: SalesOrderItem
  priceNote: PriceNoteProps
  priceWarning?: PriceWarning
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 mt-1 line-table:mt-0 line-table:pl-[7px]">
      <LaborLineMark isLabor={form.getValues(`items.${index}.is_labor`)} />
      <LinePartFacts sku={part?.sku} stock={stock} testId={`sales-order-line-sku-${index}`} />
      {/* "Below cost" of the resolved price is said by the warning below. */}
      <PriceNote {...priceNote} belowCost={false} />
      <PriceWarningNote warning={priceWarning} />
      <ReplacedPartNote replacesItemNo={item?.replaces_item_no} listPrice={item?.replacement_list_price} unitPrice={item?.unit_price} />
    </div>
  )
}

/** Quantity of a line with the unit of its part behind it. */
function QuantityCell({
  form,
  index,
  part,
  ariaLabel,
  error,
  onNextPart,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  part?: LineParts[string]
  ariaLabel: string
  error: string | null
  onNextPart: (scanned?: string) => void
}) {
  const { t } = useTranslation('sales')
  const unitLabel = useUnitLabel()
  const unit = part ? unitLabel(part.unit) : ''
  return (
    <div role="cell" className="min-w-0">
      <FormField
        control={form.control}
        name={`items.${index}.quantity`}
        render={({ field }) => (
          <>
            <CardLabel htmlFor={`line-${index}-quantity`}>
              {t('orders.create.columns.qty')}{unit ? ` (${unit})` : ''}
            </CardLabel>
            <div className="flex gap-1 line-table:gap-0.5">
              <div className="min-w-0 flex-1">
                <LineQuantityInput {...field} onValueChange={field.onChange} onNextPart={onNextPart} id={lineQuantityId(index)} aria-label={ariaLabel} className={cn(LINE_FIELD, LINE_NUMBER)} error={error} />
              </div>
              <div className={cn(LINE_TEXT, 'hidden line-table:flex')}>
                <LineUnit>{unit}</LineUnit>
              </div>
            </div>
          </>
        )}
      />
    </div>
  )
}

/** Description of a line and what is known about its part below it. */
function DescriptionCell({
  form,
  index,
  id,
  ariaLabel,
  title,
  invalid,
  error,
  facts,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  id: string
  ariaLabel: string
  title?: string
  invalid: boolean
  error: ReactNode
  facts: ReactNode
}) {
  const { t } = useTranslation('sales')
  return (
    <div role="cell" className="col-span-3 min-w-0 line-table:col-span-1">
      <FormField control={form.control} name={`items.${index}.description`} render={({ field }) => (
          <>
            <CardLabel htmlFor={id}>{t('orders.create.columns.description')}</CardLabel>
            <Textarea
              {...field}
              rows={1}
              data-main-action-shortcut
              // One line of text as on the invoice: Enter does nothing here and pasted line breaks become spaces.
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
              }}
              onChange={(event) => field.onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
              id={id}
              aria-label={ariaLabel}
              title={title}
              className={cn(LINE_FIELD, LINE_DESCRIPTION)}
              aria-invalid={invalid}
            />
            {error}
            {facts}
          </>
        )}
      />
    </div>
  )
}

function LineError({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="mt-1 text-xs text-destructive">
      {text}
    </p>
  ) : null
}

/** Names, errors and the change handler that the fields of one line share. */
function useLineFields(form: UseFormReturn<SalesOrderForm>, index: number) {
  const { t } = useTranslation('sales')
  const description = String(form.watch(`items.${index}.description`) ?? '').trim()
  const errors = getLineErrors(form.watch(`items.${index}`))
  const errorText = (key: keyof typeof errors) => (errors[key] ? t(`orders.create.errors.${errors[key]}`) : null)
  const label = description
    ? t('orders.create.lineNamed', { description, index: index + 1 })
    : t('orders.create.lineLabel', { index: index + 1 })
  // The visible label is hidden in the table layout (from 42rem): name the fields for assistive tech there.
  const fieldLabel = (column: 'description' | 'qty' | 'price') =>
    t('orders.create.fieldAria', { field: t(`orders.create.columns.${column}`), label })
  /** A typed price or discount is the user's own: the server keeps it instead of pricing the line. */
  const typedOver =
    <T,>(change: (value: T) => void) =>
    (value: T) => {
      // Stored lines carry no source; adding one would mark an untouched order as changed.
      if (form.getValues(`items.${index}.price_source`)) form.setValue(`items.${index}.price_source`, 'MANUAL')
      change(value)
    }
  return { description, label, errorText, fieldLabel, typedOver }
}

function LineRow({
  form,
  index,
  removal,
  columns,
  picks,
  tax,
  stock,
  part,
  priceNote,
  priceWarning,
  onNextPart,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  removal: SalesOrderLineRemoval & { lineKey: string }
  /** Column tracks, the same as in the header row. */
  columns: string
  picks?: SalesOrderLinePicks
  /** Rates the line may carry, and whether they have a column. */
  tax: { rates: readonly number[]; shown: boolean }
  /** Stock of the picked part against all lines of it; unset for free-text lines. */
  stock?: PartStock
  /** The picked part: its number stands under the description, its unit behind the quantity. */
  part?: LineParts[string]
  priceNote: PriceNoteProps
  priceWarning?: PriceWarning
  onNextPart: (scanned?: string) => void
}) {
  const { t } = useTranslation('sales')
  const { description, label, errorText, fieldLabel, typedOver } = useLineFields(form, index)
  const id = `line-${index}`
  const lineTotal = lineNetAmount(form.watch(`items.${index}`))
  const item = picks?.storedItems[form.getValues(`items.${index}.order_item_id`) ?? '']

  return (
    <div role="row" className={cn(LINE_ROW, columns)}>
      <span role="cell" className={cn('col-span-2 row-start-1 font-medium text-muted-foreground line-table:col-span-1 line-table:row-start-auto line-table:justify-center line-table:font-normal', LINE_TEXT)}>
        {index + 1}
      </span>
      <DescriptionCell
        form={form}
        index={index}
        id={`${id}-description`}
        ariaLabel={fieldLabel('description')}
        title={description || undefined}
        invalid={errorText('description') !== null}
        error={<LineError text={errorText('description')} />}
        facts={
          <LineFacts
            form={form}
            index={index}
            part={part}
            stock={picks?.showState ? undefined : stock}
            item={item}
            priceNote={priceNote}
            priceWarning={priceWarning}
          />
        }
      />
      <QuantityCell form={form} index={index} part={part} ariaLabel={fieldLabel('qty')} error={errorText('quantity')} onNextPart={onNextPart} />
      <div role="cell" className="min-w-0">
        <FormField
          control={form.control}
          name={`items.${index}.unit_price`}
          render={({ field }) => (
            <>
              <CardLabel htmlFor={`${id}-price`}>{t('orders.create.columns.price')}</CardLabel>
              <LineDecimalInput {...field} kind="price" onValueChange={typedOver(field.onChange)} id={`${id}-price`} aria-label={fieldLabel('price')} className={cn(LINE_FIELD, LINE_NUMBER)} error={errorText('unit_price')} />
            </>
          )}
        />
      </div>
      <DiscountCell form={form} index={index} typedOver={typedOver} error={errorText('discount')} />
      {picks?.showState && <EditableStateCell form={form} index={index} picks={picks} stock={stock} />}
      {tax.shown && <TaxCell form={form} index={index} rates={tax.rates} />}
      <div role="cell" className={cn('min-w-0 font-medium', picks?.showState && LINE_TOTAL_BESIDE_STATE, LINE_NUMBER)}>
        <CardLabel>{t('orders.create.columns.total')}</CardLabel>
        <div className={cn(LINE_TEXT, 'line-table:justify-end')}>{formatLineDecimal('price', lineTotal)}</div>
      </div>
      <div role="cell" className="col-start-3 row-start-1 justify-self-end line-table:col-start-auto line-table:row-start-auto">
        <SalesOrderLineMenu
          form={form}
          index={index}
          label={label}
          removal={removal}
          rates={tax.rates}
          item={item}
          onReleaseLine={picks?.onReleaseLine}
        />
      </div>
    </div>
  )
}

/** Subtotal and discount above the totals, only while a line has a discount. */
function DiscountSummary({ items, linkedNet }: { items: SalesOrderForm['items']; linkedNet: number }) {
  const { t } = useTranslation('sales')
  const discountTotal = calculateOrderDiscount(items)
  if (discountTotal <= 0) return null
  return (
    <dl className="px-4 pt-3 space-y-1 text-sm text-muted-foreground border-t bg-muted/50 md:flex md:flex-auto md:items-center md:justify-end md:gap-x-6 md:space-y-0 md:py-2">
      <div className="flex justify-end gap-4">
        <dt>{t('orders.create.subtotal')}</dt>
        <dd>{formatCurrency(calculateOrderSubtotal(items) + linkedNet)}</dd>
      </div>
      <div className="flex justify-end gap-4" data-testid="sales-order-discount-total">
        <dt>{t('orders.create.discountTotal')}</dt>
        <dd>−{formatCurrency(discountTotal)}</dd>
      </div>
    </dl>
  )
}

/** The price note of a line and, below it, the warning (AUT-3378). */
function linePriceProps(
  line: SalesOrderForm['items'][number],
  prices: ReturnType<typeof usePartLinePrices>,
  storedReasons?: StoredPriceReasons,
  checkedLines: readonly CheckedLine[] = [],
) {
  const priceNote = priceNoteFor(line, prices, storedReasons)
  return { priceNote, priceWarning: linePriceWarning(line, checkedLines, priceNote.belowCost) }
}

function tableLayout(picks: SalesOrderLinePicks | undefined, mixedRates: boolean) {
  const showState = Boolean(picks?.showState)
  // A stored order reads like the invoice; a new one keeps its frames, everything there is still to be filled in.
  const quiet = picks ? '' : undefined
  const columns = showState ? LINE_COLUMNS.editableState : LINE_COLUMNS.editable
  return { showState, quiet, columns: columns[mixedRates ? 'withTax' : 'plain'] }
}

/** VAT rates the lines may carry. 0 % exists in every country list, so a list inferred earlier is kept while only 0 % lines remain. */
function useAllowedRates(items: SalesOrderForm['items']): readonly number[] {
  const inferred = allowedRatesFor(items.map((item) => item?.tax_rate))
  const [kept, setKept] = useState<readonly number[]>([])
  useEffect(() => {
    if (inferred.length > 0) setKept(inferred)
  }, [inferred])
  return inferred.length > 0 ? inferred : kept
}

/** Net of every line after its discount, so the totals match what the API stores; in the bar of the page or in the card. */
function LinesTotals({
  items,
  linked,
  stored,
  storedItems,
  renderTotals,
}: {
  items: SalesOrderForm['items']
  /** Core charge and deposit lines, which are no form rows. */
  linked: ReturnType<typeof linkedLinesOf>
  stored: boolean
  /** The lines as the server has them; a gross price of a loaner fee stands only there. */
  storedItems: Parameters<typeof lineAtGross>[1]
  renderTotals?: (totals: SalesOrderTotals) => ReactNode
}) {
  const summary = summarizeTax([
    ...items.map((item) => ({ net: lineNetAmount(item), rate: item?.tax_rate, atGross: lineAtGross(item, storedItems) })),
    ...linked.map((line) => ({ net: Number(line.total), rate: Number(line.tax_rate) })),
  ])
  const linkedNet = linked.reduce((sum, line) => sum + Number(line.total), 0)
  if (renderTotals) {
    return renderTotals({ summary, subtotal: calculateOrderSubtotal(items) + linkedNet, discount: calculateOrderDiscount(items) })
  }
  return (
    <StickyTotals>
      <DiscountSummary items={items} linkedNet={linkedNet} />
      <OrderTotalsFooter summary={summary} stored={stored} />
    </StickyTotals>
  )
}

function NoLinesRow() {
  const { t } = useTranslation('sales')
  return (
    <div role="row">
      <div role="cell" className="py-8 text-center text-muted-foreground">
        {t('orders.create.noItemsAddItem')}
      </div>
    </div>
  )
}

/** Next to the lines while they scroll; a touch screen needs the room for its keyboard. */
const STICKY_ENTRY = {
  'data-sticky-entry': '',
  className: 'border-b bg-card px-2 py-1.5 pointer-fine:md:sticky pointer-fine:md:bottom-[var(--sticky-bottom-chrome-exact-h,0px)] pointer-fine:md:z-10',
}
const PLAIN_ENTRY = { className: 'border-b bg-card px-2 py-1.5' }

/** Line items of the new sales order: part search, editable rows and the running total. */
export function SalesOrderLinesCard({
  form,
  lines,
  picks,
  initialParts,
  siteId,
  orderId,
  storedReasons,
  checkedLines,
  searchRef,
  headerAction,
  renderTotals,
  coreOrder,
}: {
  form: UseFormReturn<SalesOrderForm>
  lines: Lines
  picks?: SalesOrderLinePicks
  /** Parts of stored lines, by catalog item id. */
  initialParts?: LineParts
  /** Site of the stored order; a new order is created at the active site. */
  siteId?: string | null
  /** Set for a stored order: the part search shows the stock of that order's site. */
  orderId?: string
  /** Price group of stored lines, by line id. */
  storedReasons?: StoredPriceReasons
  /** The stored lines as the server last answered them, for the price warning. */
  checkedLines?: readonly CheckedLine[]
  searchRef?: RefObject<PartSearchHandle | null>
  /** Next to "add line", e.g. an action on all lines. */
  headerAction?: ReactNode
  /** Totals outside the card, e.g. in the bar of the page; without it they stick to the end of the card. */
  renderTotals?: (totals: SalesOrderTotals) => ReactNode
  /** The order as last answered by the server: battery and core lines (AUT-4908). */
  coreOrder?: CoreOrder
}) {
  const { t } = useTranslation('sales')
  const { fields, append } = lines
  const items = form.watch('items')
  const { removal, onOrderDialog, pickedDialog } = useSalesOrderOnOrderRemoval(orderId, form, lines, picks)
  const allowedRates = useAllowedRates(items)
  const prices = usePartLinePrices(form)
  const mixedRates = hasMixedRates(items.map((item) => item?.tax_rate))
  const { showState, quiet, columns } = tableLayout(picks, mixedRates)

  const { partSearch, addPart, openNext, parts, stocks } = useCounterEntry({
    form,
    append,
    initialParts,
    siteId,
    storedItems: picks?.storedItems,
    orderId,
    searchRef,
  })

  const addFreeLine = (description: string) =>
    append(
      { description, quantity: 1, unit_price: 0, ...EMPTY_LINE_DISCOUNT },
      { focusName: `items.${fields.length}.unit_price` },
    )

  const addLaborLine = (description: string) =>
    append(
      { is_labor: true, description, quantity: 1, unit_price: 0, ...EMPTY_LINE_DISCOUNT },
      { focusName: description ? `items.${fields.length}.quantity` : `items.${fields.length}.description` },
    )

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-4 py-2 md:py-1">
        <CardTitle className="text-base">{t('orders.create.lineItems')}</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {headerAction}
        </div>
      </CardHeader>
      <CardContent flush className="@container">
        <div role="table" aria-label={t('orders.create.tableAria')} data-quiet-lines={quiet}>
          <LineHeaderRow columns={columns} state={showState} tax={mixedRates} editable />
          {fields.length === 0 ? <NoLinesRow /> : null}
          {fields.map((item, index) => (
            <Fragment key={item.id}>
            <LineRow
              form={form}
              index={index}
              removal={{ ...removal, lineKey: item.id }}
              columns={columns}
              picks={picks}
              tax={{ rates: allowedRates, shown: mixedRates }}
              stock={stocks.get(item.catalog_item_id ?? '')}
              part={parts[item.catalog_item_id ?? '']}
              {...linePriceProps(items[index], prices, storedReasons, checkedLines)}
              onNextPart={openNext}
            />
            <SalesOrderCoreLine form={form} index={index} order={coreOrder} />
            </Fragment>
          ))}
        </div>
        <div {...(renderTotals ? STICKY_ENTRY : PLAIN_ENTRY)}>
          <SalesOrderItemSearch orderId={orderId} handleRef={partSearch} onPick={addPart} onPickFree={addFreeLine} onPickLabor={addLaborLine} />
        </div>
        <SalesOrderBulkDiscount form={form} />
        <LinesTotals
          items={items}
          stored={Boolean(orderId)}
          storedItems={Object.values(picks?.storedItems ?? {})}
          linked={linkedLinesOf(coreOrder, items)}
          renderTotals={renderTotals}
        />
      </CardContent>
      <OnOrderRemoveDialog {...onOrderDialog} />
      <SalesOrderPickedRemoveDialog {...pickedDialog} />
    </Card>
  )
}

export function toSalesOrderPayload(data: SalesOrderForm) {
  return {
    customer_id: data.customer_id,
    vehicle_id: data.vehicle_id || null,
    notes: data.notes,
    ...(data.payer_order_number === undefined ? {} : { payerOrderNumber: data.payer_order_number.trim() || null }),
    ...(data.quote_valid_until ? { quote_valid_until: data.quote_valid_until } : {}),
    items: data.items.map(
      ({ order_item_id, line_discount_type, line_discount_value, returned_core_quantity, core_charge_removed, deposit_unit_net, ...item }) => ({
      ...item,
      ...(order_item_id ? { id: order_item_id } : {}),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      ...(item.tax_rate === undefined ? {} : { tax_rate: Number(item.tax_rate) }),
      ...lineDiscountPayload({ ...item, line_discount_type, line_discount_value }),
      ...coreInputsPayload({ returned_core_quantity, core_charge_removed, deposit_unit_net }, Number(item.quantity)),
    })),
  }
}

/** After the customer comes the part search; a blocked customer and the discount question (AUT-3381) come first. */
function startPartSearch(customer: Customer, isAskingDiscounts: () => boolean, partSearch: PartSearchHandle | null): boolean {
  if (customer.block_level === 'ALL' || isAskingDiscounts()) return false
  partSearch?.start()
  return true
}

/** A plain click keeps the unsaved-entries prompt and the empty-draft cleanup; "open in new tab" stays a real link. */
function cancelToList(event: MouseEvent, navigate: (to: string) => void | Promise<void>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  void navigate('/sales-orders')
}

/** A correction of a legacy document starts with its number in the notes, a tyre quote with season and size. */
function initialNotes(t: TFunction<'sales'>, params: URLSearchParams): string {
  const legacyDocNo = params.get('legacyDocNo')
  return legacyDocNo ? t('legacyHistory.correctionNote', { ns: 'common', number: legacyDocNo }) : tyreQuoteNote(params, t)
}

export default function SalesOrderCreate() {
  const { t } = useTranslation('sales')
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const [searchParams] = useSearchParams()
  const preselectedCustomerId = searchParams.get('customerId')
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const { data: preselectedCustomer } = useCustomer(preselectedCustomerId || '')

  const form = useForm<SalesOrderForm>({
    defaultValues: {
      customer_id: '',
      vehicle_id: '',
      notes: initialNotes(t, searchParams),
      payer_order_number: '',
      items: [],
      quote_valid_until: initialQuoteValidUntil(searchParams),
    },
  })
  const lines = useFieldArray({ control: form.control, name: 'items' })
  const partSearch = useRef<PartSearchHandle>(null)
  const hold = useSalesOrderCreateHold(selectedCustomer, form, toSalesOrderPayload)
  const { block, payer } = hold
  const quote = useSalesQuoteDraft(form, searchParams.get('quote') === '1', hold.isHeld)
  const { saveStatus, finish, flush, hasUnsavedEntries, discardEmptyDraft, savedLines, savedOrder } = useSalesOrderDraft(
    form,
    hold.toPayload,
    undefined,
    undefined,
    quote.isHeld,
    payer.onSaveError,
  )
  const { customerFieldRef, done: handleDone, navigate, leaveDialog } = useSalesOrderCreateGuards(
    form,
    finish,
    hasUnsavedEntries,
    discardEmptyDraft,
  )

  const recipient = useSalesOrderRecipient(form, hold, selectedCustomer, setSelectedCustomer, preselectedCustomer, savedOrder)
  const { chooseCustomer, discountDialog, isAskingDiscounts, walkIn } = recipient
  const doneReason = quote.doneReasonAfter(recipient.doneReason)

  const finishAction = useSalesOrderFinishAction(() => {
    // Whatever this "Done" left unsaved (invalid line, failed save) is held again.
    if (hold.release()) void handleDone().finally(hold.hold)
  }, !doneReason, quote.isQuote)

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-4"
        leading={
          <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
            <button aria-label={t('orders.create.backAria')} onClick={() => navigate(-1)}>
              <ArrowLeft className="h-4 w-4" />
            </button>
          </Button>
        }
        title={quote.title}
        description={quote.orderOnly(t('orders.create.description'))}
        actions={<SalesOrderSaveState status={saveStatus} canRetry={hold.savesByItself} onRetry={() => void flush()} />}
      />

      <Form {...form}>
        <form onSubmit={(event) => event.preventDefault()} className="space-y-4">
          <Card>
            <CardHeader className="px-4 py-3">
              <CardTitle className="text-base">{t('orders.create.customerDetails')}</CardTitle>
            </CardHeader>
            <CardContent className="grid items-start gap-4 px-4 pb-4 md:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
              <SalesOrderRecipientFields
                form={form}
                walkIn={walkIn}
                customer={selectedCustomer}
                onChoose={chooseCustomer}
                block={block}
                payerBlock={payer.block}
                customerFieldRef={customerFieldRef}
                onCustomerSelected={(customer) => startPartSearch(customer, isAskingDiscounts, partSearch.current)}
              />
              <SalesQuoteValidityField form={form} quote={quote} />
              <FormField
                control={form.control}
                name="payer_order_number"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>{t('orders.customerNumber.label')}</FormLabel>
                    <FormControl>
                      <Input {...field} maxLength={100} className="max-sm:min-h-11" />
                    </FormControl>
                  </FormItem>
                )}
              />
              <div>
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem className="flex flex-col">
                      <FormLabel>{t('orders.create.internalNotes')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('orders.detail.notesPlaceholder')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </CardContent>
          </Card>

          <SalesOrderLinesCard form={form} lines={lines} checkedLines={savedLines} searchRef={partSearch} coreOrder={savedOrder} />
          {discountDialog}

          <div className="flex justify-end gap-4">
            <Button variant="outline" className="max-md:min-h-11" asChild>
              <Link
                to="/sales-orders"
                onClick={(event) => cancelToList(event, navigate)}
              >
                {t('shared.cancel')}
              </Link>
            </Button>
            <div className="flex flex-col items-end gap-1">
              <RegistryActionButton
                action={finishAction.action}
                record={finishAction.record}
                runContext={finishAction.context}
                access={finishAction.access}
                variant="default"
                size="lg"
                showIcon={false}
                whenUnavailable="disable"
                className="max-sm:min-h-11"
                aria-describedby={disabledReasonDescribedBy('sales-order-done-reason', doneReason)}
              />
              <DisabledReason id="sales-order-done-reason" reason={doneReason} />
            </div>
          </div>
        </form>
      </Form>
      {leaveDialog}
    </div>
  )
}
