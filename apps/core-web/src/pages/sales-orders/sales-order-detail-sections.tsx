import type { ReactNode } from 'react'
import { LaborLineMark } from './LaborLineMark'
import { PriceWarningNote } from './PriceWarningNote'
import { storedPriceWarning } from './sales-order-price-warning'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { hasPickedColumn } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { cn, formatCurrency } from '@/lib/utils'
import { vehicleOptionLabel } from './sales-order-form'
import { OrderTotalsFooter } from '@/components/sales/OrderTotalsFooter'
import { summarizeTax } from './sales-order-tax'
import {
  CardLabel,
  LINE_COLUMNS,
  LINE_DISCOUNT_BELOW,
  LINE_DISCOUNT_LABEL,
  LINE_NUMBER,
  LINE_NUMBER_INSET,
  LINE_ROW,
  LINE_TOTAL_BESIDE_PICKED,
  LineHeaderRow,
  LineUnit,
  StickyTotals,
} from './sales-order-line-layout'
import { LinePartFacts, LinePickedCell } from './sales-order-line-cells'
import { formatQuantityLocalized } from '@/lib/format/display'
import { formatLineDecimal } from '@/lib/line-decimal'
import { useUnitLabel } from '@/lib/inventory-unit'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import { useOpenSalesOrderStock, type PartStock } from './sales-order-stock'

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

/** Why and when a cancelled order ended. */
export function SalesOrderCancelledCard({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  if (order.status !== 'CANCELLED') return null

  return (
    <Card data-testid="sales-order-cancelled-card">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.cancel.cardTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 px-4 pb-3">
        <p className="whitespace-pre-wrap break-words">{order.cancel_reason}</p>
        {order.cancelled_at && (
          <p className="text-sm text-muted-foreground">{formatDate(order.cancelled_at)}</p>
        )}
      </CardContent>
    </Card>
  )
}

function CustomerContact({ customer }: { customer: SalesOrder['customer'] }) {
  return (
    <>
      <div className="flex flex-wrap gap-x-3 break-all text-muted-foreground">
        <span>{customer.email}</span>
        <span>{customer.phone}</span>
      </div>
      <div>
        {[customer.address_street, [customer.address_zip, customer.address_city].filter(Boolean).join(' '), customer.address_country]
          .filter(Boolean)
          .join(', ')}
      </div>
    </>
  )
}

export function SalesOrderCustomerCard({
  customer,
  children,
}: {
  customer: SalesOrder['customer']
  /** Customer actions of the page; the walk-in customer has nothing else to show. */
  children?: ReactNode
}) {
  const { t } = useTranslation('sales')

  return (
    <Card data-slot="customer">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.customer')}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-3">
          <span className="text-base font-medium">
            {customer.type === 'COMPANY' ? customer.company_name : `${customer.first_name} ${customer.last_name}`}
          </span>
          {!customer.is_walk_in && (
            <Button variant="link" className="h-auto px-0 max-sm:min-h-11" asChild>
              <Link to={`/customers/${customer.id}`}>{t('orders.detail.viewProfile')}</Link>
            </Button>
          )}
        </div>
        <OverdueInvoicesHint customerId={customer.id} />
        <SalesOrderBlockNotice blockLevel={customer.block_level} blockReason={customer.block_reason} />
        {/* AUT-3368: the walk-in customer has no contact data and no profile. */}
        {!customer.is_walk_in && <CustomerContact customer={customer} />}
        {children}
      </CardContent>
    </Card>
  )
}

/** The Code 128 of the order's scanner number: the clerk scans it on the printed order (ADR-0044 section 10). */
export function SalesOrderScannerCard({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  if (!order.scanner_barcode_svg || !order.scanner_number) return null

  return (
    <Card data-testid="sales-order-barcode">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.scannerCode')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 px-4 pb-3">
        <img
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(order.scanner_barcode_svg)}`}
          alt={order.scanner_number}
          className="h-10 max-w-full"
        />
        <div className="font-mono text-xs">{order.scanner_number}</div>
      </CardContent>
    </Card>
  )
}

export function SalesOrderVehicleCard({ vehicle }: { vehicle: NonNullable<SalesOrder['vehicle']> }) {
  const { t } = useTranslation('sales')

  return (
    <Card data-slot="vehicle">
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.vehicle')}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 text-sm">
        <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal break-words px-0 text-left font-medium max-sm:min-h-11" asChild>
          <Link to={`/vehicles/${vehicle.id}`}>{vehicleOptionLabel(vehicle)}</Link>
        </Button>
        <div className="text-muted-foreground">{vehicle.year}</div>
        <div className="break-all">{t('orders.detail.vinLabel', { vin: vehicle.vin })}</div>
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

  return (
    <Card>
      <CardHeader className="px-4 pb-1 pt-3">
        <CardTitle className="text-sm font-semibold">{t('orders.detail.notes')}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-3 text-sm">
        <InlineEdit
          mode="textarea"
          rows={2}
          value={notes ?? ''}
          onSave={onSave}
          placeholder={t('orders.detail.notesPlaceholder')}
          emptyText={t('orders.detail.notesEmpty')}
          readOnly={readOnly}
          ariaLabel={t('orders.detail.notesAria')}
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
  showPicked,
  onReleaseLine,
  onPickLine,
}: {
  items: SalesOrder['items']
  stocks: ReadonlyMap<string, PartStock>
  showPicked: boolean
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
      className={cn(LINE_ROW, 'line-table:py-2', showPicked ? LINE_COLUMNS.lockedPicked : LINE_COLUMNS.locked)}
    >
      <span role="cell" className="hidden text-center text-muted-foreground line-table:block">
        {index + 1}
      </span>
      <div role="cell" className="col-span-3 min-w-0 break-words line-table:col-span-1">
        <div className="font-medium">{item.description}</div>
        <LaborLineMark isLabor={item.is_labor} />
        <LinePartFacts sku={item.catalog_item?.sku} stock={item.catalog_item_id ? stocks.get(item.catalog_item_id) : undefined} />
        <ReplacedPartNote replacesItemNo={item.replaces_item_no} listPrice={item.replacement_list_price} unitPrice={item.unit_price} />
        <PriceWarningNote warning={storedPriceWarning(item)} />
        <LineSupplyInfo lineId={item.id} />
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
      <div role="cell" className={cn(LINE_NUMBER, showPicked && cn('col-span-3', LINE_DISCOUNT_BELOW))} data-testid={`sales-order-discount-${item.id}`}>
        <CardLabel className={showPicked ? LINE_DISCOUNT_LABEL : undefined}>{t('orders.create.columns.discount')}</CardLabel>
        {discountText(item)}
      </div>
      {showPicked && (
        <LinePickedCell
          item={item}
          quantity={Number(item.quantity)}
          hasPart={Boolean(item.catalog_item_id || item.catalog_item)}
          className="line-table:pointer-fine:-my-1 line-table:pointer-fine:min-h-7"
          onReleaseLine={onReleaseLine}
          onPickLine={onPickLine}
        />
      )}
      <div role="cell" className={cn(LINE_NUMBER, LINE_NUMBER_INSET)}>
        <CardLabel>{t('orders.detail.columns.tax')}</CardLabel>
        {Number(item.tax_rate)} %
      </div>
      <div role="cell" className={cn('font-medium', showPicked && LINE_TOTAL_BESIDE_PICKED, LINE_NUMBER)}>
        <CardLabel>{t('orders.detail.columns.total')}</CardLabel>
        {formatLineDecimal('price', Number(item.total))}
      </div>
    </div>
  ))
}

function SalesOrderDiscountSummary({ items }: { items: SalesOrder['items'] }) {
  const { t } = useTranslation('sales')
  const subtotal = items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0)
  const discount = subtotal - items.reduce((sum, item) => sum + Number(item.total), 0)
  if (discount <= 0.004) return null

  return (
    <dl className="px-4 pt-3 space-y-1 text-sm text-muted-foreground border-t bg-muted/50 md:flex md:flex-auto md:items-center md:justify-end md:gap-x-6 md:space-y-0 md:py-2" data-testid="sales-order-discount-summary">
      <div className="flex justify-end gap-4">
        <dt>{t('orders.detail.subtotal')}</dt>
        <dd>{formatCurrency(subtotal)}</dd>
      </div>
      <div className="flex justify-end gap-4">
        <dt>{t('orders.detail.discountTotal')}</dt>
        <dd>−{formatCurrency(discount)}</dd>
      </div>
    </dl>
  )
}

export function SalesOrderItemsCard({
  order,
  onReleaseLine,
  onPickLine,
  headerAction,
}: {
  order: SalesOrder
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
  /** Right of the title, e.g. an action on all lines. */
  headerAction?: ReactNode
}) {
  const { t } = useTranslation('sales')
  const showPicked = hasPickedColumn(order)
  const stocks = useOpenSalesOrderStock(order)

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-4 py-3">
        <CardTitle className="text-base font-semibold">{t('orders.detail.orderItems')}</CardTitle>
        {headerAction}
      </CardHeader>
      <CardContent className="@container p-0">
        <div role="table" aria-label={t('orders.detail.tableAria')}>
          <LineHeaderRow columns={showPicked ? LINE_COLUMNS.lockedPicked : LINE_COLUMNS.locked} picked={showPicked} editable={false} />
          <SalesOrderItemRows
            items={order.items}
            stocks={stocks}
            showPicked={showPicked}
            onReleaseLine={onReleaseLine}
            onPickLine={onPickLine}
          />
        </div>
        <StickyTotals>
          <SalesOrderDiscountSummary items={order.items} />
          <OrderTotalsFooter
            summary={summarizeTax(
              order.items.map((item) => ({
                net: Number(item.total),
                rate: Number(item.tax_rate),
                atGross: item.gross_unit_price
                  ? { quantity: Number(item.quantity), unitPrice: Number(item.unit_price), grossUnitPrice: Number(item.gross_unit_price) }
                  : undefined,
              })),
            )}
          />
        </StickyTotals>
      </CardContent>
    </Card>
  )
}
