import type { ReactNode } from 'react'
import { LaborLineMark } from './LaborLineMark'
import { PriceWarningNote } from './PriceWarningNote'
import { storedPriceWarning } from './sales-order-price-warning'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { hasPickedColumn } from '@/features/actions/action-role-predicates'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { cn } from '@/lib/utils'
import { hasMixedRates, summarizeTax } from './sales-order-tax'
import {
  CardLabel,
  LINE_COLUMNS,
  LINE_DISCOUNT_BELOW,
  LINE_DISCOUNT_LABEL,
  LINE_NUMBER,
  LINE_NUMBER_INSET,
  LINE_ROW,
  LINE_TOTAL_BESIDE_STATE,
  LineHeaderRow,
  LineUnit,
} from './sales-order-line-layout'
import { LinePartFacts, LineStateCell, useReleaseEntry } from './sales-order-line-cells'
import { SalesOrderMoreMenu } from './SalesOrderMoreMenu'
import { LINE_MENU_TRIGGER } from './SalesOrderLineMenu'
import type { SalesOrderTotals } from './SalesOrderTotalsBar'
import { formatQuantityLocalized } from '@/lib/format/display'
import { formatLineDecimal } from '@/lib/line-decimal'
import { useUnitLabel } from '@/lib/inventory-unit'
import { useOpenSalesOrderStock, type PartStock } from './sales-order-stock'

/** The order is part of a partial delivery: a follow-up order, or one that has them. */
export function hasLinkedOrders({ follow_up_of: origin, follow_ups: followUps }: SalesOrder): boolean {
  return Boolean(origin) || (followUps ?? []).length > 0
}

/** AUT-3373: the order a follow-up came from, and the follow-ups of an order. */
export function SalesOrderLinkedOrdersCard({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const links = [
    ...(order.follow_up_of ? [{ ...order.follow_up_of, labelKey: 'orders.detail.partial.followUpOf' as const }] : []),
    ...(order.follow_ups ?? []).map((followUp) => ({ ...followUp, labelKey: 'orders.detail.partial.followUp' as const })),
  ]
  if (links.length === 0) return null

  return (
    <Card data-testid="sales-order-linked-orders">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.partial.linkedTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 px-4 pb-3">
        {links.map((link) => (
          <Button key={link.id} variant="link" className="flex h-auto min-h-11 max-w-full justify-start whitespace-normal px-0 text-left" asChild>
            <Link to={`/sales-orders/${link.id}`}>{t(link.labelKey, { number: link.order_number })}</Link>
          </Button>
        ))}
      </CardContent>
    </Card>
  )
}

/** QR code of the order's scanner number, read by the warehouse scanner (ADR-0044 section 10). */
export function SalesOrderScannerCard({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  // Scanners read umlauts differently, so only a plain number gets a code.
  if (!order.scanner_number || !/^[ -~]+$/.test(order.scanner_number)) return null

  return (
    <Card data-testid="sales-order-barcode">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.scannerCode')}</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center gap-3 px-4 pb-3">
        <QrCode value={order.scanner_number} label={order.scanner_number} className="h-24 w-24 rounded-sm" />
        <div className="min-w-0 break-all font-mono text-xs">{order.scanner_number}</div>
      </CardContent>
    </Card>
  )
}

export function SalesOrderNotesCard({
  notes,
  readOnly,
  onSave,
}: {
  notes: string | null | undefined
  readOnly: boolean
  onSave: (next: string) => Promise<void>
}) {
  const { t } = useTranslation('sales')

  // No empty card: without notes only the line that adds them, and nothing where nobody may.
  if (!notes && readOnly) return null
  return (
    <Card>
      {notes ? (
        <CardHeader className="px-4 pb-1 pt-3">
          <CardTitle className="text-sm font-semibold">{t('orders.detail.notes')}</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent className={cn('px-4 text-sm', notes ? 'pb-3' : 'py-1')}>
        <InlineEdit
          mode="textarea"
          rows={2}
          value={notes ?? ''}
          onSave={onSave}
          placeholder={t('orders.detail.notesPlaceholder')}
          emptyText={t('orders.detail.notesEmpty')}
          readOnly={readOnly}
          ariaLabel={t('orders.detail.notesAria')}
          displayClassName={notes ? undefined : 'py-2 not-italic'}
        />
      </CardContent>
    </Card>
  )
}

type LineCallback = (itemId: string) => void | Promise<void>

/** What the line discount takes off: "−10 %" or "−100,00 €", "–" without one. */
function discountText({ line_discount_type: type, line_discount_value: value }: SalesOrder['items'][number]): string {
  if (!type || !value) return '–'
  return type === 'PERCENTAGE' ? `−${formatLineDecimal('qty', Number(value))} %` : `−${formatLineDecimal('price', Number(value))} €`
}

function SalesOrderItemRows({
  items,
  stocks,
  showState,
  showTax,
  columns,
  onReleaseLine,
  onPickLine,
}: {
  items: SalesOrder['items']
  stocks: ReadonlyMap<string, PartStock>
  showState: boolean
  showTax: boolean
  /** Column tracks, the same as in the header row. */
  columns: string
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
}) {
  const { t, i18n } = useTranslation('sales')
  const unitLabel = useUnitLabel()

  if (items.length === 0) {
    return (
      <div role="row">
        <div role="cell" className="py-6 text-center text-muted-foreground">
          {t('orders.detail.noItems')}
        </div>
      </div>
    )
  }

  return items.map((item, index) => (
    <div
      key={item.id}
      role="row"
      className={cn(LINE_ROW, 'line-table:py-2', columns)}
    >
      <span role="cell" className="hidden text-center text-muted-foreground line-table:block">
        {index + 1}
      </span>
      <div role="cell" className="col-span-3 min-w-0 break-words line-table:col-span-1">
        <div className="font-medium">{item.description}</div>
        <LaborLineMark isLabor={item.is_labor} />
        <LinePartFacts sku={item.catalog_item?.sku} stock={showState || !item.catalog_item_id ? undefined : stocks.get(item.catalog_item_id)} />
        <ReplacedPartNote replacesItemNo={item.replaces_item_no} listPrice={item.replacement_list_price} unitPrice={item.unit_price} />
        <PriceWarningNote warning={storedPriceWarning(item)} />
      </div>
      <div role="cell" className={LINE_NUMBER}>
        <CardLabel>{t('orders.detail.columns.qty')}</CardLabel>
        <span className="flex gap-1 line-table:justify-end line-table:gap-[9px]">
          {formatQuantityLocalized(item.quantity, i18n.language)}
          <LineUnit>{item.catalog_item ? unitLabel(item.catalog_item.unit) : ''}</LineUnit>
        </span>
      </div>
      <div role="cell" className={cn(LINE_NUMBER, LINE_NUMBER_INSET)}>
        <CardLabel>{t('orders.detail.columns.price')}</CardLabel>
        {formatLineDecimal('price', Number(item.unit_price))}
      </div>
      <div role="cell" className={cn(LINE_NUMBER, showState && cn('col-span-3', LINE_DISCOUNT_BELOW))} data-testid={`sales-order-discount-${item.id}`}>
        <CardLabel className={showState ? LINE_DISCOUNT_LABEL : undefined}>{t('orders.create.columns.discount')}</CardLabel>
        {discountText(item)}
      </div>
      {showState && (
        <LineStateCell
          item={item}
          line={{
            catalogItemId: item.catalog_item_id,
            hasPart: Boolean(item.catalog_item_id || item.catalog_item),
            quantity: Number(item.quantity),
          }}
          stock={stocks.get(item.catalog_item_id ?? '')}
          className="line-table:pointer-fine:-my-1 line-table:pointer-fine:min-h-7"
          onPickLine={onPickLine}
        />
      )}
      {showTax && (
        <div role="cell" className={cn(LINE_NUMBER, LINE_NUMBER_INSET)}>
          <CardLabel>{t('orders.detail.columns.tax')}</CardLabel>
          {Number(item.tax_rate)} %
        </div>
      )}
      <div role="cell" className={cn('font-medium', showState && LINE_TOTAL_BESIDE_STATE, LINE_NUMBER)}>
        <CardLabel>{t('orders.detail.columns.total')}</CardLabel>
        {formatLineDecimal('price', Number(item.total))}
      </div>
      {showState && <LockedLineMenu item={item} onReleaseLine={onReleaseLine} />}
    </div>
  ))
}

/** "⋯" of a line whose text and price are closed: parts set aside can still go back. */
function LockedLineMenu({ item, onReleaseLine }: { item: SalesOrder['items'][number]; onReleaseLine?: LineCallback }) {
  const { t } = useTranslation('sales')
  const entries = useReleaseEntry(item, onReleaseLine)
  return (
    <div role="cell" className="justify-self-end line-table:pointer-fine:-my-1">
      <SalesOrderMoreMenu label={t('orders.detail.lineMenu', { label: item.description })} triggerClassName={LINE_MENU_TRIGGER} entries={entries} />
    </div>
  )
}

/** Totals of the stored lines, with what the discounts take off. */
function storedTotals(items: SalesOrder['items']): SalesOrderTotals {
  const subtotal = items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0)
  return {
    summary: summarizeTax(
      items.map((item) => ({
        net: Number(item.total),
        rate: Number(item.tax_rate),
        atGross: item.gross_unit_price
          ? { quantity: Number(item.quantity), unitPrice: Number(item.unit_price), grossUnitPrice: Number(item.gross_unit_price) }
          : undefined,
      })),
    ),
    subtotal,
    discount: subtotal - items.reduce((sum, item) => sum + Number(item.total), 0),
  }
}

export function SalesOrderItemsCard({
  order,
  onReleaseLine,
  onPickLine,
  titleHint,
  headerAction,
  renderTotals,
}: {
  order: SalesOrder
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
  /** Beside the title: why the lines are locked. */
  titleHint?: ReactNode
  /** Right of the title, e.g. an action on all lines. */
  headerAction?: ReactNode
  renderTotals: (totals: SalesOrderTotals) => ReactNode
}) {
  const { t } = useTranslation('sales')
  const showState = hasPickedColumn(order)
  const { stocks } = useOpenSalesOrderStock(order)
  const showTax = hasMixedRates(order.items.map((item) => Number(item.tax_rate)))
  const columns = (showState ? LINE_COLUMNS.lockedState : LINE_COLUMNS.locked)[showTax ? 'withTax' : 'plain']

  return (
    <Card>
      <CardHeader className="flex min-h-13 flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <CardTitle className="text-base font-semibold">{t('orders.detail.orderItems')}</CardTitle>
          {titleHint}
        </div>
        {headerAction}
      </CardHeader>
      <CardContent className="@container p-0">
        <div role="table" aria-label={t('orders.detail.tableAria')}>
          <LineHeaderRow columns={columns} state={showState} tax={showTax} editable={false} />
          <SalesOrderItemRows
            items={order.items}
            stocks={stocks}
            showState={showState}
            showTax={showTax}
            columns={columns}
            onReleaseLine={onReleaseLine}
            onPickLine={onPickLine}
          />
        </div>
        {renderTotals(storedTotals(order.items))}
      </CardContent>
    </Card>
  )
}
