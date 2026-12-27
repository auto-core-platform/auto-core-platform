import { useMemo, type ReactNode } from 'react'
import { LaborLineMark } from './LaborLineMark'
import { PriceWarningNote } from './PriceWarningNote'
import { storedPriceWarning } from './sales-order-price-warning'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import {
  createSalesOrderLinePickAction,
  createSalesOrderLineReleasePicksAction,
} from '@/features/actions/sales-order-row-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { isSalesOrderIssued } from '@/features/actions/action-role-predicates'
import { formatDate } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { cn, formatCurrency } from '@/lib/utils'
import { vehicleOptionLabel } from './sales-order-form'
import { OrderTotalsFooter } from '@/components/sales/OrderTotalsFooter'
import { summarizeTax } from './sales-order-tax'
import { CardLabel, LINE_ROW_BASE, LineHeaderRow, StickyTotals } from './sales-order-line-layout'
import { OverdueInvoicesHint } from '@/components/customers/OverdueInvoicesHint'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'
import { SalesOrderStockBadge } from './SalesOrderStockBadge'
import { LineSupplyInfo } from '@/features/part-supply/LineSupplyInfo'
import { useOpenSalesOrderStock, type PartStock } from './sales-order-stock'

const ITEM_COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_3.5rem_8rem_5.5rem_3.5rem_6rem]'
/** Once the invoice is issued the parts are handed over: no picked column. */
const ISSUED_ITEM_COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_3.5rem_5.5rem_3.5rem_6rem]'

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

function SalesOrderPickedCell({
  item,
  onReleaseLine,
  onPickLine,
}: {
  item: SalesOrder['items'][number]
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
}) {
  const { t } = useTranslation('sales')
  return (
    <div role="cell">
      <CardLabel>{t('orders.detail.columns.picked')}</CardLabel>
      <span className="inline-flex flex-wrap items-center gap-1">
        <span data-testid={`sales-order-picked-${item.id}`}>{Number(item.picked_quantity ?? 0)}</span>
        <SalesOrderLinePickButtons item={item} onReleaseLine={onReleaseLine} onPickLine={onPickLine} />
      </span>
    </div>
  )
}

/** "Bereitgelegt" and its reset for one line; each shows only when it has something to do. */
export function SalesOrderLinePickButtons({
  item,
  onReleaseLine,
  onPickLine,
}: {
  item: SalesOrder['items'][number]
  onReleaseLine?: LineCallback
  onPickLine?: LineCallback
}) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const pickAction = useMemo(() => createSalesOrderLinePickAction(t), [t])
  const releaseAction = useMemo(() => createSalesOrderLineReleasePicksAction(t), [t])
  const pickContext = useMemo(() => (onPickLine ? { onPickLine } : null), [onPickLine])
  const releaseContext = useMemo(() => (onReleaseLine ? { onReleaseLine } : null), [onReleaseLine])
  const buttonProps = {
    record: item,
    access,
    variant: 'ghost',
    size: 'icon',
    label: '',
    iconClassName: 'mr-0',
    className: 'min-h-11 min-w-11',
  } as const

  return (
    <>
      {pickContext && (
        <RegistryActionButton
          {...buttonProps}
          action={pickAction}
          runContext={pickContext}
          aria-label={t('orders.detail.pickLine')}
          title={t('orders.detail.pickLine')}
        />
      )}
      {releaseContext && (
        <RegistryActionButton
          {...buttonProps}
          action={releaseAction}
          runContext={releaseContext}
          aria-label={t('orders.detail.releaseLinePicks')}
        />
      )}
    </>
  )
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
  const { t } = useTranslation('sales')

  if (items.length === 0) {
    return (
      <div role="row">
        <div role="cell" className="py-6 text-center text-muted-foreground">
          {t('orders.detail.noItems')}
        </div>
      </div>
    )
  }

  const stockBadge = (catalogItemId: string | null | undefined) => {
    const stock = catalogItemId ? stocks.get(catalogItemId) : undefined
    return stock && <SalesOrderStockBadge {...stock} />
  }

  return items.map((item) => (
    <div key={item.id} role="row" className={cn(LINE_ROW_BASE, 'grid-cols-2 @xl:py-1', showPicked ? ITEM_COLUMNS : ISSUED_ITEM_COLUMNS)}>
      <div role="cell" className="col-span-2 min-w-0 @xl:col-span-1">
        <div className="font-medium">{item.description}</div>
        <LaborLineMark isLabor={item.is_labor} />
        <div className="text-xs text-muted-foreground">{item.catalog_item?.sku}</div>
        <ReplacedPartNote replacesItemNo={item.replaces_item_no} listPrice={item.replacement_list_price} unitPrice={item.unit_price} />
        <PriceWarningNote warning={storedPriceWarning(item)} />
        {stockBadge(item.catalog_item_id)}
        <LineSupplyInfo lineId={item.id} />
      </div>
      <div role="cell">
        <CardLabel>{t('orders.detail.columns.qty')}</CardLabel>
        {Number(item.quantity)}
      </div>
      {showPicked && (
        <SalesOrderPickedCell item={item} onReleaseLine={onReleaseLine} onPickLine={onPickLine} />
      )}
      <div role="cell">
        <CardLabel>{t('orders.detail.columns.price')}</CardLabel>
        {formatCurrency(Number(item.unit_price))}
        {item.line_discount_type && item.line_discount_value && (
          <div className="text-xs text-muted-foreground" data-testid={`sales-order-discount-${item.id}`}>
            {t('orders.detail.discountLine', {
              value:
                item.line_discount_type === 'PERCENTAGE'
                  ? `${Number(item.line_discount_value)} %`
                  : formatCurrency(Number(item.line_discount_value)),
            })}
          </div>
        )}
      </div>
      <div role="cell">
        <CardLabel>{t('orders.detail.columns.tax')}</CardLabel>
        {Number(item.tax_rate)} %
      </div>
      <div role="cell" className="@xl:text-right">
        <CardLabel>{t('orders.detail.columns.total')}</CardLabel>
        {formatCurrency(Number(item.total))}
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
  const showPicked = !isSalesOrderIssued(order)
  const stocks = useOpenSalesOrderStock(order)

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-4 py-3">
        <CardTitle className="text-base font-semibold">{t('orders.detail.orderItems')}</CardTitle>
        {headerAction}
      </CardHeader>
      <CardContent className="@container p-0">
        <div role="table" aria-label={t('orders.detail.tableAria')}>
          <LineHeaderRow columns={showPicked ? ITEM_COLUMNS : ISSUED_ITEM_COLUMNS}>
            <span role="columnheader">{t('orders.detail.columns.description')}</span>
            <span role="columnheader">{t('orders.detail.columns.qty')}</span>
            {showPicked && <span role="columnheader">{t('orders.detail.columns.picked')}</span>}
            <span role="columnheader">{t('orders.detail.columns.price')}</span>
            <span role="columnheader">{t('orders.detail.columns.tax')}</span>
            <span role="columnheader" className="text-right">{t('orders.detail.columns.total')}</span>
          </LineHeaderRow>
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
              order.items.map((item) => ({ net: Number(item.total), rate: Number(item.tax_rate) })),
            )}
          />
        </StickyTotals>
      </CardContent>
    </Card>
  )
}
