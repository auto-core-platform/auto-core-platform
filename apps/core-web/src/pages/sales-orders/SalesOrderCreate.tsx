import { useState, useEffect, useMemo, useRef, type RefObject, type MouseEvent } from 'react'
import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useForm, useFieldArray } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { useCustomer } from '@/api/customers'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { cn, formatCurrency } from '@/lib/utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { Customer, SalesOrderItem } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSalesOrderLineReleasePicksAction } from '@/features/actions/sales-order-row-actions'
import { PageHeader } from '@/components/layout/PageHeader'
import {
  calculateOrderDiscount,
  calculateOrderSubtotal,
  EMPTY_LINE_DISCOUNT,
  getLineErrors,
  lineDiscountPayload,
  lineNetAmount,
  type SalesOrderForm,
} from './sales-order-form'
import { allowedRatesFor, summarizeTax } from './sales-order-tax'
import { OrderTotalsFooter } from '@/components/sales/OrderTotalsFooter'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SalesOrderItemSearch } from './SalesOrderItemSearch'
import type { PartSearchHandle } from './use-part-search-opening'
import { LineQuantityInput } from './LineQuantityInput'
import { lineQuantityId } from './sales-order-counter-entry'
import { useCounterEntry } from './useCounterEntry'
import { priceNoteFor, usePartLinePrices, type StoredPriceReasons } from './usePartLinePrices'
import { PriceNote, type PriceNoteProps } from '@/components/parts/PriceNote'
import { LaborLineMark } from './LaborLineMark'
import { PriceWarningNote } from './PriceWarningNote'
import { linePriceWarning, type CheckedLine, type PriceWarning } from './sales-order-price-warning'
import { CardLabel, LineHeaderRow, lineRowBase, StickyTotals, type LineTableAt } from './sales-order-line-layout'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import type { PartStock } from './sales-order-stock'
import { useSalesOrderDraft } from './useSalesOrderDraft'
import { useSalesOrderCreateGuards } from './useSalesOrderCreateGuards'
import { OnOrderRemoveDialog } from '@/features/part-cancellations/OnOrderRemoveDialog'
import { SalesOrderPickedRemoveDialog } from './SalesOrderPickedRemoveDialog'
import { useSalesOrderOnOrderRemoval } from './useSalesOrderOnOrderRemoval'
import { useSalesOrderFinishAction, type SalesOrderLineRemoval } from './useSalesOrderLineActions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { useSalesOrderCreateHold } from './useSalesOrderCreateHold'
import { initialQuoteValidUntil } from './sales-quote'
import { SalesQuoteValidityField } from './SalesQuoteValidityField'
import { useSalesQuoteDraft } from './useSalesQuoteDraft'
import { SalesOrderSaveState } from './SalesOrderSaveState'
import { useSalesOrderRecipient } from './useSalesOrderRecipient'
import { SalesOrderRecipientFields } from './SalesOrderRecipientFields'
import { SalesOrderBulkDiscount } from './SalesOrderBulkDiscount'

// Two table tiers: the discount takes a second row first, and joins the line from the wider one.
const LINE_COLUMNS =
  '@xl:grid-cols-[2rem_minmax(0,1fr)_5.25rem_6.5rem_5.5rem_6rem_2.75rem] @3xl:grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_6rem_9rem_5.5rem_5.5rem_2.75rem] @3xl:gap-x-2'
// The picked column makes the row wider than `@xl` can hold, so the detail editor only lays out as a table from `@3xl`.
const LINE_COLUMNS_WITH_PICKS =
  '@3xl:grid-cols-[2rem_minmax(0,1fr)_5.25rem_6.5rem_7rem_5.5rem_6rem_2.75rem] @4xl:grid-cols-[1.5rem_minmax(0,1fr)_4.25rem_6rem_9rem_6.5rem_5.5rem_5.5rem_2.75rem] @4xl:gap-x-2'

/** Table-layout classes of a line row, per container width at which the row becomes a table row. */
const LINE_TABLE_CELLS = {
  '@xl': {
    number: '@xl:col-span-1 @xl:row-start-auto @xl:text-center @xl:font-normal',
    description: '@xl:col-span-1',
    compact: '@xl:min-h-0',
    remove: '@xl:col-start-auto @xl:row-start-auto',
    discount: '@xl:col-span-3 @xl:col-start-2 @xl:py-2 @3xl:order-none @3xl:col-span-1 @3xl:col-start-auto @3xl:py-0',
    inlineLabel: '@3xl:hidden',
    inlineHeader: 'hidden @3xl:block',
    control: '@3xl:pointer-fine:min-h-9',
    discountValue: '@3xl:px-2',
    discountType: '@3xl:w-16 @3xl:shrink-0 @3xl:px-2',
  },
  '@3xl': {
    number: '@3xl:col-span-1 @3xl:row-start-auto @3xl:text-center @3xl:font-normal',
    description: '@3xl:col-span-1',
    compact: '@3xl:min-h-0',
    remove: '@3xl:col-start-auto @3xl:row-start-auto',
    discount: '@3xl:col-span-3 @3xl:col-start-2 @3xl:py-2 @4xl:order-none @4xl:col-span-1 @4xl:col-start-auto @4xl:py-0',
    inlineLabel: '@4xl:hidden',
    inlineHeader: 'hidden @4xl:block',
    control: '@4xl:pointer-fine:min-h-9',
    discountValue: '@4xl:px-2',
    discountType: '@4xl:w-16 @4xl:shrink-0 @4xl:px-2',
  },
} as const

/** Detail-page extras of the lines card: stock already picked per stored line and the per-line reset. */
export type SalesOrderLinePicks = {
  storedItems: Record<string, SalesOrderItem>
  /** See `SalesOrderLineUndo`: removed lines of a stored order can be taken back. */
  keepsLineId: (lineId: string) => boolean
  onReleaseLine?: (itemId: string) => void
}

function PickedCell({ itemId, picks, at }: { itemId?: string; picks: SalesOrderLinePicks; at: LineTableAt }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const releaseAction = useMemo(() => createSalesOrderLineReleasePicksAction(t), [t])
  const { onReleaseLine } = picks
  const releaseContext = useMemo(() => (onReleaseLine ? { onReleaseLine } : null), [onReleaseLine])
  const item = itemId ? picks.storedItems[itemId] : undefined

  return (
    <div role="cell" className="min-w-0">
      <CardLabel at={at}>{t('orders.detail.columns.picked')}</CardLabel>
      <span className={cn('inline-flex min-h-11 items-center gap-1', LINE_TABLE_CELLS[at].compact)}>
        <span data-testid={itemId ? `sales-order-picked-${itemId}` : undefined}>{Number(item?.picked_quantity ?? 0)}</span>
        {releaseContext && item && (
          <RegistryActionButton
            action={releaseAction}
            record={item}
            runContext={releaseContext}
            access={access}
            variant="ghost"
            size="icon"
            label=""
            iconClassName="mr-0"
            className="min-h-11 min-w-11"
            aria-label={t('orders.detail.releaseLinePicks')}
          />
        )}
      </span>
    </div>
  )
}

type Lines = UseFieldArrayReturn<SalesOrderForm, 'items'>

function LineRow({
  form,
  index,
  removal,
  picks,
  allowedRates,
  stock,
  sku,
  priceNote,
  priceWarning,
  onNextPart,
}: {
  form: UseFormReturn<SalesOrderForm>
  index: number
  removal: SalesOrderLineRemoval & { lineKey: string }
  picks?: SalesOrderLinePicks
  allowedRates: readonly number[]
  /** Stock of the picked part against all lines of it; unset for free-text lines. */
  stock?: PartStock
  /** Part number of the picked part, shown once under the description. */
  sku?: string
  priceNote: PriceNoteProps
  priceWarning?: PriceWarning
  onNextPart: (scanned?: string) => void
}) {
  const { t } = useTranslation('sales')
  const description = String(form.watch(`items.${index}.description`) ?? '').trim()
  const errors = getLineErrors(form.watch(`items.${index}`))
  const errorText = (key: keyof typeof errors) => (errors[key] ? t(`orders.create.errors.${errors[key]}`) : null)
  const fieldError = (key: keyof typeof errors) =>
    errors[key] ? (
      <p role="alert" className="mt-1 text-xs text-destructive">
        {errorText(key)}
      </p>
    ) : null
  const label = description
    ? t('orders.create.lineNamed', { description, index: index + 1 })
    : t('orders.create.lineLabel', { index: index + 1 })

  const id = `line-${index}`
  // The visible label is hidden in the table layout (from 42rem): name the fields for assistive tech there.
  const fieldLabel = (column: 'description' | 'qty' | 'price') =>
    t('orders.create.fieldAria', { field: t(`orders.create.columns.${column}`), label })
  const lineTotal = lineNetAmount(form.watch(`items.${index}`))
  /** A typed price or discount is the user's own: the server keeps it instead of pricing the line. */
  const typedOver =
    <T,>(change: (value: T) => void) =>
    (value: T) => {
      // Stored lines carry no source; adding one would mark an untouched order as changed.
      if (form.getValues(`items.${index}.price_source`)) form.setValue(`items.${index}.price_source`, 'MANUAL')
      change(value)
    }
  const at: LineTableAt = picks ? '@3xl' : '@xl'
  const table = LINE_TABLE_CELLS[at]

  return (
    <div role="row" className={cn(lineRowBase(at), 'grid-cols-3', at === '@xl' ? '@3xl:py-1' : '@4xl:py-1', picks ? LINE_COLUMNS_WITH_PICKS : LINE_COLUMNS)}>
      <span role="cell" className={cn('col-span-2 row-start-1 text-sm font-medium text-muted-foreground', table.number)}>
        {index + 1}
      </span>
      <div role="cell" className={cn('col-span-3 min-w-0', table.description)}>
        <FormField control={form.control} name={`items.${index}.description`} render={({ field }) => (
            <>
              <CardLabel htmlFor={`${id}-description`} at={at}>{t('orders.create.columns.description')}</CardLabel>
              <Input {...field} id={`${id}-description`} aria-label={fieldLabel('description')} className={cn('min-h-11', table.control)} aria-invalid={Boolean(errors.description)} />
              {fieldError('description')}
              <div className="flex flex-wrap items-baseline gap-x-2">
                <LaborLineMark isLabor={form.getValues(`items.${index}.is_labor`)} />
                {sku ? (
                  <p className="mt-1 text-xs text-muted-foreground" data-testid={`sales-order-line-sku-${index}`}>
                    {sku}
                  </p>
                ) : null}
                {/* "Below cost" of the resolved price is said by the warning below. */}
                <PriceNote {...priceNote} belowCost={false} />
                <PriceWarningNote warning={priceWarning} />
                {stock && <SalesOrderStockBadge {...stock} />}
              </div>
              <LineSupplyInfo lineId={form.getValues(`items.${index}.order_item_id`)} />
            </>
          )}
        />
      </div>
      <div role="cell" className="min-w-0">
        <FormField
          control={form.control}
          name={`items.${index}.quantity`}
          render={({ field }) => (
            <>
              <CardLabel htmlFor={`${id}-quantity`} at={at}>{t('orders.create.columns.qty')}</CardLabel>
              <LineQuantityInput {...field} onValueChange={field.onChange} onNextPart={onNextPart} id={lineQuantityId(index)} aria-label={fieldLabel('qty')} className={cn('min-h-11', table.control)} error={errorText('quantity')} />
            </>
          )}
        />
      </div>
      <div role="cell" className="min-w-0">
        <FormField
          control={form.control}
          name={`items.${index}.unit_price`}
          render={({ field }) => (
            <>
              <CardLabel htmlFor={`${id}-price`} at={at}>{t('orders.create.columns.price')}</CardLabel>
              <LineDecimalInput {...field} kind="price" onValueChange={typedOver(field.onChange)} id={`${id}-price`} aria-label={fieldLabel('price')} className={cn('min-h-11', table.control)} error={errorText('unit_price')} />
            </>
          )}
        />
      </div>
      <div role="cell" className={cn('order-1 col-span-3 min-w-0', table.discount)}>
        <label htmlFor={`${id}-discount`} className={cn('mb-1 block text-xs font-medium text-muted-foreground', table.inlineLabel)}>
          {t('orders.create.columns.discount')}
        </label>
        <div className="flex gap-1">
          <FormField
            control={form.control}
            name={`items.${index}.line_discount_value`}
            render={({ field }) => (
              <div className="w-full min-w-0">
                <LineDecimalInput
                  {...field}
                  kind="price"
                  optional
                  value={field.value}
                  onValueChange={typedOver(field.onChange)}
                  id={`${id}-discount`}
                  className={cn('min-h-11 min-w-0', table.control, table.discountValue)}
                  aria-label={t('orders.create.discountValueAria', { index: index + 1 })}
                  aria-invalid={Boolean(errors.discount)}
                />
              </div>
            )}
          />
          <FormField
            control={form.control}
            name={`items.${index}.line_discount_type`}
            render={({ field }) => (
              <select
                className={cn(mobileNativeSelectClass, 'min-h-11', table.control, table.discountType)}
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
        {fieldError('discount')}
      </div>
      {picks && <PickedCell itemId={form.watch(`items.${index}.order_item_id`)} picks={picks} at={at} />}
      <div role="cell" className="min-w-0">
        <FormField
          control={form.control}
          name={`items.${index}.tax_rate`}
          render={({ field }) => (
            <>
              <CardLabel at={at}>{t('orders.create.columns.tax')}</CardLabel>
              <Select
                value={field.value === undefined ? '' : String(field.value)}
                onValueChange={(value) => field.onChange(Number(value))}
                disabled={allowedRates.length === 0}
              >
                <SelectTrigger
                  className={cn('min-h-11 min-w-[5.5rem]', table.control)}
                  aria-label={t('orders.create.taxRateAria', { index: index + 1 })}
                  data-testid={`sales-order-tax-rate-${index}`}
                >
                  <SelectValue placeholder="–" />
                </SelectTrigger>
                <SelectContent>
                  {allowedRates.map((rate) => (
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
      <div role="cell" className="min-w-0 font-medium">
        <CardLabel at={at}>{t('orders.create.columns.total')}</CardLabel>
        <div className={cn('flex min-h-11 items-center', table.compact)}>{formatCurrency(lineTotal)}</div>
      </div>
      <div role="cell" className={cn('col-start-3 row-start-1 justify-self-end', table.remove)}>
        <RegistryActionByIdButton
          definitions={removal.definitions}
          actionId={lineRemoveChildId(ENTITY_ACTION_IDS.salesOrderRemoveLine, removal.lineKey)}
          record={removal.record}
          runContext={removal.context}
          access={removal.access}
          variant="ghost"
          size="icon"
          label=""
          icon={Trash2}
          iconClassName="mr-0"
          className="min-h-11 min-w-11 text-destructive"
          aria-label={t('orders.create.removeLineAria', { label })}
        />
      </div>
    </div>
  )
}

/** Subtotal and discount above the totals, only while a line has a discount. */
function DiscountSummary({ items }: { items: SalesOrderForm['items'] }) {
  const { t } = useTranslation('sales')
  const discountTotal = calculateOrderDiscount(items)
  if (discountTotal <= 0) return null
  return (
    <dl className="px-4 pt-3 space-y-1 text-sm text-muted-foreground border-t bg-muted/50 md:flex md:flex-auto md:items-center md:justify-end md:gap-x-6 md:space-y-0 md:py-2">
      <div className="flex justify-end gap-4">
        <dt>{t('orders.create.subtotal')}</dt>
        <dd>{formatCurrency(calculateOrderSubtotal(items))}</dd>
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

/** Column headers of the table layout; the detail page adds the picked column. */
function LinesHeader({ picked }: { picked: boolean }) {
  const { t } = useTranslation('sales')
  const at: LineTableAt = picked ? '@3xl' : '@xl'
  return (
    <LineHeaderRow columns={picked ? LINE_COLUMNS_WITH_PICKS : LINE_COLUMNS} at={at}>
      <span role="columnheader" className="text-center">{t('orders.create.rowNumber')}</span>
      <span role="columnheader">{t('orders.create.columns.description')}</span>
      <span role="columnheader">{t('orders.create.columns.qty')}</span>
      <span role="columnheader">{t('orders.create.columns.price')}</span>
      <span role="columnheader" className={LINE_TABLE_CELLS[at].inlineHeader}>
        {t('orders.create.columns.discount')}
      </span>
      {picked && <span role="columnheader">{t('orders.detail.columns.picked')}</span>}
      <span role="columnheader">{t('orders.create.columns.tax')}</span>
      <span role="columnheader">{t('orders.create.columns.total')}</span>
      <span role="columnheader" aria-hidden="true" />
    </LineHeaderRow>
  )
}

/** Line items of the new sales order: part search, editable rows and the running total. */
export function SalesOrderLinesCard({
  form,
  lines,
  picks,
  initialSkus,
  siteId,
  orderId,
  storedReasons,
  checkedLines,
  searchRef,
}: {
  form: UseFormReturn<SalesOrderForm>
  lines: Lines
  picks?: SalesOrderLinePicks
  /** Part numbers of stored lines, by catalog item id. */
  initialSkus?: Record<string, string>
  /** Site of the stored order; a new order is created at the active site. */
  siteId?: string | null
  /** Set for a stored order: the part search shows the stock of that order's site. */
  orderId?: string
  /** Price group of stored lines, by line id. */
  storedReasons?: StoredPriceReasons
  /** The stored lines as the server last answered them, for the price warning. */
  checkedLines?: readonly CheckedLine[]
  searchRef?: RefObject<PartSearchHandle | null>
}) {
  const { t } = useTranslation('sales')
  const { fields, append } = lines
  const items = form.watch('items')
  const { removal, onOrderDialog, pickedDialog } = useSalesOrderOnOrderRemoval(orderId, form, lines, picks)
  // 0 % exists in every country list, so a list inferred earlier is kept while only 0 % lines remain.
  const inferred = allowedRatesFor(items.map((item) => item?.tax_rate))
  const [kept, setKept] = useState<readonly number[]>([])
  useEffect(() => {
    if (inferred.length > 0) setKept(inferred)
  }, [inferred])
  const allowedRates = inferred.length > 0 ? inferred : kept
  // Net of every line after its discount, so the footer matches the totals the API stores.
  const summary = summarizeTax(items.map((item) => ({ net: lineNetAmount(item), rate: item?.tax_rate })))

  const prices = usePartLinePrices(form)

  const { partSearch, addPart, openNext, skus, stocks } = useCounterEntry({
    form,
    append,
    initialSkus,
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
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-4 py-3">
        <CardTitle className="text-base">{t('orders.create.lineItems')}</CardTitle>
        <SalesOrderItemSearch orderId={orderId} handleRef={partSearch} onPick={addPart} onPickFree={addFreeLine} onPickLabor={addLaborLine} />
      </CardHeader>
      <CardContent className="@container p-0">
        <div role="table" aria-label={t('orders.create.tableAria')}>
          <LinesHeader picked={Boolean(picks)} />
          {fields.length === 0 ? (
            <div role="row">
              <div role="cell" className="py-8 text-center text-muted-foreground">
                {t('orders.create.noItemsAddItem')}
              </div>
            </div>
          ) : (
            fields.map((item, index) => (
              <LineRow
                key={item.id}
                form={form}
                index={index}
                removal={{ ...removal, lineKey: item.id }}
                picks={picks}
                allowedRates={allowedRates}
                stock={stocks.get(item.catalog_item_id ?? '')}
                sku={item.catalog_item_id ? skus[item.catalog_item_id] : undefined}
                {...linePriceProps(items[index], prices, storedReasons, checkedLines)}
                onNextPart={openNext}
              />
            ))
          )}
        </div>
        <SalesOrderBulkDiscount form={form} />
        <StickyTotals>
          <DiscountSummary items={items} />
          <OrderTotalsFooter summary={summary} />
        </StickyTotals>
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
    ...(data.quote_valid_until ? { quote_valid_until: data.quote_valid_until } : {}),
    items: data.items.map(({ order_item_id, line_discount_type, line_discount_value, ...item }) => ({
      ...item,
      ...(order_item_id ? { id: order_item_id } : {}),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      ...(item.tax_rate === undefined ? {} : { tax_rate: Number(item.tax_rate) }),
      ...lineDiscountPayload({ ...item, line_discount_type, line_discount_value }),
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

/** A correction of a legacy document starts with its number in the notes. */
function initialNotes(t: TFunction<'sales'>, legacyDocNo: string | null): string {
  return legacyDocNo ? t('legacyHistory.correctionNote', { ns: 'common', number: legacyDocNo }) : ''
}

export default function SalesOrderCreate() {
  const { t } = useTranslation('sales')
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const [searchParams] = useSearchParams()
  const preselectedCustomerId = searchParams.get('customerId')
  const legacyDocNo = searchParams.get('legacyDocNo')
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const { data: preselectedCustomer } = useCustomer(preselectedCustomerId || '')

  const form = useForm<SalesOrderForm>({
    defaultValues: {
      customer_id: '',
      vehicle_id: '',
      notes: initialNotes(t, legacyDocNo),
      items: [],
      quote_valid_until: initialQuoteValidUntil(searchParams),
    },
  })
  const lines = useFieldArray({ control: form.control, name: 'items' })
  const partSearch = useRef<PartSearchHandle>(null)
  const hold = useSalesOrderCreateHold(selectedCustomer, form, toSalesOrderPayload)
  const { block, payer } = hold
  const quote = useSalesQuoteDraft(form, searchParams.get('quote') === '1', hold.isHeld)
  const { saveStatus, finish, flush, hasUnsavedEntries, discardEmptyDraft, savedLines } = useSalesOrderDraft(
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

  const recipient = useSalesOrderRecipient(form, hold, selectedCustomer, setSelectedCustomer, preselectedCustomer)
  const { chooseCustomer, discountDialog, isAskingDiscounts, walkIn } = recipient
  const doneReason = quote.doneReasonAfter(recipient.doneReason)

  const finishAction = useSalesOrderFinishAction(() => {
    // Whatever this "Done" left unsaved (invalid line, failed save) is held again.
    if (hold.release()) void handleDone().finally(hold.hold)
  }, !doneReason)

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
              <div>
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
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

          <SalesOrderLinesCard form={form} lines={lines} checkedLines={savedLines} searchRef={partSearch} />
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
