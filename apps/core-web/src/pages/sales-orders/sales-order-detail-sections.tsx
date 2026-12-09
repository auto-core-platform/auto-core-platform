import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { createSalesOrderLineReleasePicksAction } from '@/features/actions/sales-order-row-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { cn, formatCurrency } from '@/lib/utils'
import { CardLabel, LINE_ROW_BASE, LineHeaderRow } from './sales-order-line-layout'

const ITEM_COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_5rem_7rem_7rem_7rem]'

export function SalesOrderCustomerCard({ customer }: { customer: SalesOrder['customer'] }) {
  const { t } = useTranslation('sales')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.customer')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="font-medium text-lg">
          {customer.type === 'COMPANY' ? customer.company_name : `${customer.first_name} ${customer.last_name}`}
        </div>
        <div className="text-sm text-muted-foreground mt-2">
          <div>{customer.email}</div>
          <div>{customer.phone}</div>
        </div>
        <div className="mt-4 pt-4 border-t text-sm">
          <div>{customer.address_street}</div>
          <div>
            {customer.address_zip} {customer.address_city}
          </div>
          <div>{customer.address_country}</div>
        </div>
        <Button variant="link" className="px-0 mt-2" asChild>
          <Link to={`/customers/${customer.id}`}>{t('orders.detail.viewProfile')}</Link>
        </Button>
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
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.scannerCode')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        <img
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(order.scanner_barcode_svg)}`}
          alt={order.scanner_number}
          className="h-12 max-w-full"
        />
        <div className="font-mono text-xs">{order.scanner_number}</div>
      </CardContent>
    </Card>
  )
}

export function SalesOrderVehicleCard({ vehicle }: { vehicle: NonNullable<SalesOrder['vehicle']> }) {
  const { t } = useTranslation('sales')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.vehicle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="font-medium">
          {vehicle.make} {vehicle.model}
        </div>
        <div className="text-sm text-muted-foreground">{vehicle.year}</div>
        <div className="mt-2 text-sm">{t('orders.detail.vinLabel', { vin: vehicle.vin })}</div>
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
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.notes')}</CardTitle>
      </CardHeader>
      <CardContent>
        <InlineEdit
          mode="textarea"
          rows={5}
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

type ReleaseLine = (itemId: string) => void | Promise<void>

function SalesOrderItemRows({ items, onReleaseLine }: { items: SalesOrder['items']; onReleaseLine?: ReleaseLine }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const releaseAction = useMemo(() => createSalesOrderLineReleasePicksAction(t), [t])
  const releaseContext = useMemo(() => (onReleaseLine ? { onReleaseLine } : null), [onReleaseLine])

  if (items.length === 0) {
    return (
      <div role="row">
        <div role="cell" className="py-6 text-center text-muted-foreground">
          {t('orders.detail.noItems')}
        </div>
      </div>
    )
  }

  return items.map((item) => (
    <div key={item.id} role="row" className={cn(LINE_ROW_BASE, 'grid-cols-2', ITEM_COLUMNS)}>
      <div role="cell" className="col-span-2 min-w-0 @xl:col-span-1">
        <div className="font-medium">{item.description}</div>
        <div className="text-xs text-muted-foreground">{item.catalog_item?.sku}</div>
      </div>
      <div role="cell">
        <CardLabel>{t('orders.detail.columns.qty')}</CardLabel>
        {Number(item.quantity)}
      </div>
      <div role="cell">
        <CardLabel>{t('orders.detail.columns.picked')}</CardLabel>
        <span className="inline-flex items-center gap-1">
          <span data-testid={`sales-order-picked-${item.id}`}>{Number(item.picked_quantity ?? 0)}</span>
          {releaseContext && (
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
    <dl className="px-4 pt-3 space-y-1 text-sm text-muted-foreground border-t bg-muted/50" data-testid="sales-order-discount-summary">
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

export function SalesOrderItemsCard({ order, onReleaseLine }: { order: SalesOrder; onReleaseLine?: ReleaseLine }) {
  const { t } = useTranslation('sales')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('orders.detail.orderItems')}</CardTitle>
      </CardHeader>
      <CardContent className="@container p-0">
        <div role="table" aria-label={t('orders.detail.tableAria')}>
          <LineHeaderRow columns={ITEM_COLUMNS}>
            <span role="columnheader">{t('orders.detail.columns.description')}</span>
            <span role="columnheader">{t('orders.detail.columns.qty')}</span>
            <span role="columnheader">{t('orders.detail.columns.picked')}</span>
            <span role="columnheader">{t('orders.detail.columns.price')}</span>
            <span role="columnheader" className="text-right">{t('orders.detail.columns.total')}</span>
          </LineHeaderRow>
          <SalesOrderItemRows items={order.items} onReleaseLine={onReleaseLine} />
        </div>
        <SalesOrderDiscountSummary items={order.items} />
        <div className="p-4 flex justify-end items-center gap-4 border-t bg-muted/50">
          <span className="text-muted-foreground font-medium">{t('orders.detail.totalAmount')}</span>
          <span className="text-2xl font-bold">{formatCurrency(Number(order.total_amount))}</span>
        </div>
      </CardContent>
    </Card>
  )
}
