import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-mobile'
import { LegacyHistoryTabContent } from '@/features/legacy-history/LegacyHistoryTab'
import { formatCurrency } from '@/lib/utils'
import { formatDate } from '@/lib/format'
import {
  getActiveOrders,
  getWorkshopOrderTotal,
  toNumber,
  type ActiveOrderRow,
  type VehicleDetailResponse,
  type VehicleInvoiceSummary,
  type VehicleWorkshopOrderSummary,
} from './vehicle-detail-model'
import { useVehicleHistory } from './useVehicleHistory'
import { HistoryCount, HistoryLoadMore } from './VehicleHistoryControls'
import { customerMarkOf, hasHiddenAmounts, type CustomerMark } from './vehicle-customer-mark'
import { AmountRevealToggle, CustomerAmount, CustomerMarkLine } from './VehicleCustomerMark'

type RecordTableProps = {
  headers: string[]
  emptyText: string
  isEmpty: boolean
  mobileItems?: ReactNode
  /** Above and below the rows, e.g. the history total and "load more". */
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

/** Card with a table whose last column is right-aligned and an empty-state row (card list on phones). */
function RecordTable({ headers, emptyText, isEmpty, mobileItems, header, footer, children }: RecordTableProps) {
  const isMobile = useIsMobile()

  if (isMobile && mobileItems !== undefined) {
    return (
      <Card>
        <CardContent className='p-0'>
          {header}
          {isEmpty ? (
            <p className='py-4 text-center text-sm text-muted-foreground'>{emptyText}</p>
          ) : (
            <ul className='divide-y divide-border'>{mobileItems}</ul>
          )}
          {footer}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent className='p-0'>
        {header}
        <Table>
          <TableHeader>
            <TableRow>
              {headers.map((header, index) => (
                <TableHead key={header} className={index === headers.length - 1 ? 'text-right' : undefined}>
                  {header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {children}
            {isEmpty && (
              <TableRow>
                <TableCell colSpan={headers.length} className='text-center py-4 text-muted-foreground'>
                  {emptyText}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {footer}
      </CardContent>
    </Card>
  )
}

type MobileOrderCardProps = {
  to: string
  ariaLabel: string
  title: string
  subtitle: string
  status: string
  total: ReactNode
  note?: ReactNode
}

// Stretched link: the ::after layer covers the whole (relative) row/card, so the full row stays clickable.
const ROW_LINK_CLASS =
  'inline-flex min-h-11 items-center rounded-sm outline-none after:absolute after:inset-0 after:content-[""] focus-visible:ring-2 focus-visible:ring-ring'

export function MobileOrderCard({ to, ariaLabel, title, subtitle, status, total, note }: MobileOrderCardProps) {
  return (
    <li className='relative'>
      <div className='flex min-h-14 items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent/50'>
        <div className='min-w-0 flex-1'>
          <div className='break-words font-medium'>
            <Link to={to} aria-label={ariaLabel} className={ROW_LINK_CLASS}>
              {title}
            </Link>
          </div>
          <div className='text-sm text-muted-foreground'>{subtitle}</div>
          {note}
        </div>
        <div className='flex shrink-0 flex-col items-end gap-1'>
          <StatusBadge status={status} className='whitespace-nowrap' />
          <div className='text-sm tabular-nums text-muted-foreground'>{total}</div>
        </div>
      </div>
    </li>
  )
}

type NavigableRowProps = {
  to: string
  ariaLabel: string
  number: string
  note?: ReactNode
  children: ReactNode
}

type OwnedRowProps = { mark: CustomerMark | null; revealed: boolean }

function NavigableRow({ to, ariaLabel, number, note, children }: NavigableRowProps) {
  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='font-medium'>
        <Link to={to} aria-label={ariaLabel} className={ROW_LINK_CLASS}>
          {number}
        </Link>
        {note}
      </TableCell>
      {children}
    </TableRow>
  )
}

function ActiveOrderTableRow({ order, mark, revealed }: { order: ActiveOrderRow } & OwnedRowProps) {
  const { t } = useTranslation('vehicles')
  const isService = order.type === 'Service'

  return (
    <NavigableRow
      to={isService ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
      ariaLabel={
        isService
          ? t('detail.aria.openServiceOrder', { number: order.number })
          : t('detail.aria.openSalesOrder', { number: order.number })
      }
      number={order.number}
      note={<CustomerMarkLine mark={mark} />}
    >
      <TableCell>{t(isService ? 'detail.orderTypes.service' : 'detail.orderTypes.sales')}</TableCell>
      <TableCell>{formatDate(order.date)}</TableCell>
      <TableCell><StatusBadge status={order.status} /></TableCell>
      <TableCell className='text-right'><CustomerAmount mark={mark} revealed={revealed}>{formatCurrency(order.total)}</CustomerAmount></TableCell>
    </NavigableRow>
  )
}

function InvoiceTableRow({ invoice, mark, revealed }: { invoice: VehicleInvoiceSummary } & OwnedRowProps) {
  const { t } = useTranslation('vehicles')

  return (
    <NavigableRow
      to={`/sales/invoices/${invoice.id}`}
      ariaLabel={t('detail.aria.openInvoice', { number: invoice.invoice_number || invoice.id })}
      number={invoice.invoice_number || t('shared.draft')}
      note={<CustomerMarkLine mark={mark} />}
    >
      <TableCell>{formatDate(invoice.date)}</TableCell>
      <TableCell><StatusBadge status={invoice.status} /></TableCell>
      <TableCell className='text-right'><CustomerAmount mark={mark} revealed={revealed}>{formatCurrency(toNumber(invoice.total_gross))}</CustomerAmount></TableCell>
    </NavigableRow>
  )
}

function ServiceOrderTableRow({ order, mark, revealed }: { order: VehicleWorkshopOrderSummary } & OwnedRowProps) {
  const { t } = useTranslation('vehicles')

  return (
    <NavigableRow
      to={`/workshop/orders/${order.id}`}
      ariaLabel={t('detail.aria.openServiceOrder', { number: order.order_number ?? order.id })}
      number={order.order_number ?? `#${order.id}`}
      note={<CustomerMarkLine mark={mark} />}
    >
      <TableCell>{formatDate(order.createdAt)}</TableCell>
      <TableCell><StatusBadge status={order.status} /></TableCell>
      <TableCell className='text-right'><CustomerAmount mark={mark} revealed={revealed}>{formatCurrency(getWorkshopOrderTotal(order))}</CustomerAmount></TableCell>
    </NavigableRow>
  )
}

export function VehicleOrderTabs({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const activeOrders = getActiveOrders(vehicle)
  const history = useVehicleHistory(vehicle)
  const invoices = history.invoices.rows
  const workshopOrders = history.workshopOrders.rows
  const [revealed, setRevealed] = useState(false)
  const markOf = (customerId: string | null | undefined) => customerMarkOf(vehicle, customerId)
  const owned = (customerId: string | null | undefined, value: string) => ({
    note: <CustomerMarkLine mark={markOf(customerId)} />,
    total: <CustomerAmount mark={markOf(customerId)} revealed={revealed}>{value}</CustomerAmount>,
  })

  return (
    <Tabs defaultValue='orders'>
      <TabsList className='h-auto min-h-9 flex-wrap gap-1 max-sm:flex max-sm:w-full max-sm:justify-start max-sm:[&_[role=tab]]:min-h-11 max-sm:[&_[role=tab]]:shrink-0'>
        <TabsTrigger value='orders'>{t('detail.tabs.activeOrders')}</TabsTrigger>
        <TabsTrigger value='invoices'>{t('detail.tabs.invoiceHistory')}</TabsTrigger>
        <TabsTrigger value='service'>{t('detail.tabs.serviceOrders')}</TabsTrigger>
        <TabsTrigger value='history'>{t('legacyHistory.tab', { ns: 'common' })}</TabsTrigger>
      </TabsList>
      {hasHiddenAmounts(vehicle) && <AmountRevealToggle revealed={revealed} onToggle={() => setRevealed((value) => !value)} />}

      <TabsContent value='orders' className='mt-4'>
        <RecordTable
          headers={[
            t('detail.tables.orderNumber'),
            t('detail.tables.type'),
            t('detail.tables.date'),
            t('detail.tables.status'),
            t('detail.tables.total'),
          ]}
          emptyText={t('detail.tables.noActiveOrders')}
          isEmpty={activeOrders.length === 0}
          mobileItems={activeOrders.map((order) => {
            const isService = order.type === 'Service'
            return (
              <MobileOrderCard
                key={`${order.type}-${order.id}`}
                to={isService ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
                ariaLabel={
                  isService
                    ? t('detail.aria.openServiceOrder', { number: order.number })
                    : t('detail.aria.openSalesOrder', { number: order.number })
                }
                title={order.number}
                subtitle={`${t(isService ? 'detail.orderTypes.service' : 'detail.orderTypes.sales')} · ${formatDate(order.date)}`}
                status={order.status}
                {...owned(order.customerId, formatCurrency(order.total))}
              />
            )
          })}
        >
          {activeOrders.map((order) => (
            <ActiveOrderTableRow key={`${order.type}-${order.id}`} order={order} mark={markOf(order.customerId)} revealed={revealed} />
          ))}
        </RecordTable>
      </TabsContent>

      <TabsContent value='invoices' className='mt-4'>
        <RecordTable
          headers={[
            t('detail.tables.invoiceNumber'),
            t('detail.tables.date'),
            t('detail.tables.status'),
            t('detail.tables.total'),
          ]}
          header={<HistoryCount kind='invoices' history={history.invoices} />}
          footer={<HistoryLoadMore kind='invoices' history={history.invoices} />}
          emptyText={t('detail.tables.noInvoices')}
          isEmpty={invoices.length === 0}
          mobileItems={invoices.map((invoice) => (
            <MobileOrderCard
              key={invoice.id}
              to={`/sales/invoices/${invoice.id}`}
              ariaLabel={t('detail.aria.openInvoice', { number: invoice.invoice_number || invoice.id })}
              title={invoice.invoice_number || t('shared.draft')}
              subtitle={formatDate(invoice.date)}
              status={invoice.status}
              {...owned(invoice.customer_id, formatCurrency(toNumber(invoice.total_gross)))}
            />
          ))}
        >
          {invoices.map((invoice) => (
            <InvoiceTableRow key={invoice.id} invoice={invoice} mark={markOf(invoice.customer_id)} revealed={revealed} />
          ))}
        </RecordTable>
      </TabsContent>

      <TabsContent value='service' className='mt-4'>
        <RecordTable
          headers={[
            t('detail.tables.serviceOrderNumber'),
            t('detail.tables.date'),
            t('detail.tables.status'),
            t('detail.tables.total'),
          ]}
          header={<HistoryCount kind='orders' history={history.workshopOrders} />}
          footer={<HistoryLoadMore kind='orders' history={history.workshopOrders} />}
          emptyText={t('detail.tables.noServiceOrders')}
          isEmpty={workshopOrders.length === 0}
          mobileItems={workshopOrders.map((order) => (
            <MobileOrderCard
              key={order.id}
              to={`/workshop/orders/${order.id}`}
              ariaLabel={t('detail.aria.openServiceOrder', { number: order.order_number ?? order.id })}
              title={order.order_number ?? `#${order.id}`}
              subtitle={formatDate(order.createdAt)}
              status={order.status}
              {...owned(order.customer_id, formatCurrency(getWorkshopOrderTotal(order)))}
            />
          ))}
        >
          {workshopOrders.map((order) => (
            <ServiceOrderTableRow key={order.id} order={order} mark={markOf(order.customer_id)} revealed={revealed} />
          ))}
        </RecordTable>
      </TabsContent>

      <LegacyHistoryTabContent
        vehicleId={vehicle.id}
        describeOwner={(doc, value) => owned(doc.customer_id, value)}
      />
    </Tabs>
  )
}
