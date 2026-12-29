import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TableCell } from '@/components/ui/table'
import { LegacyHistoryTabContent } from '@/features/legacy-history/LegacyHistoryTab'
import { formatCurrency } from '@/lib/utils'
import { formatDate } from '@/lib/format'
import {
  getActiveOrders,
  toNumber,
  type ActiveOrderRow,
  type VehicleDetailResponse,
  type VehicleInvoiceSummary,
} from './vehicle-detail-model'
import { useVehicleHistory } from './useVehicleHistory'
import { HistoryCount, HistoryLoadMore } from './VehicleHistoryControls'
import { MobileOrderCard, NavigableRow, RecordTable } from './vehicle-record-table'
import { VehicleDocumentsTab } from './VehicleDocumentsTab'
import { VehicleServiceOrders } from './VehicleServiceOrders'
import { customerMarkOf, hasHiddenAmounts, type CustomerMark } from './vehicle-customer-mark'
import { AmountRevealToggle, CustomerAmount, CustomerMarkLine } from './VehicleCustomerMark'

type OwnedRowProps = { mark: CustomerMark | null; revealed: boolean }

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
      <TableCell>{formatDate(order.createdAt)}</TableCell>
      <TableCell>{formatDate(order.scheduledAt)}</TableCell>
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

export function VehicleOrderTabs({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const activeOrders = getActiveOrders(vehicle)
  const history = useVehicleHistory(vehicle)
  const invoices = history.invoices.rows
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
        <TabsTrigger value='documents'>{t('detail.tabs.documents')}</TabsTrigger>
      </TabsList>
      {hasHiddenAmounts(vehicle) && <AmountRevealToggle revealed={revealed} onToggle={() => setRevealed((value) => !value)} />}

      <TabsContent value='orders' className='mt-4'>
        <RecordTable
          headers={[
            t('detail.tables.orderNumber'),
            t('detail.tables.type'),
            t('detail.tables.createdAt'),
            t('detail.tables.scheduledAt'),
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
                subtitle={[
                  t(isService ? 'detail.orderTypes.service' : 'detail.orderTypes.sales'),
                  order.scheduledAt && t('detail.dates.scheduled', { date: formatDate(order.scheduledAt) }),
                  t('detail.dates.created', { date: formatDate(order.createdAt) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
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
        <VehicleServiceOrders history={history.workshopOrders} markOf={markOf} revealed={revealed} />
      </TabsContent>

      <TabsContent value='documents' className='mt-4'>
        <VehicleDocumentsTab vehicle={vehicle} />
      </TabsContent>

      <LegacyHistoryTabContent
        vehicleId={vehicle.id}
        describeOwner={(doc, value) => owned(doc.customer_id, value)}
      />
    </Tabs>
  )
}
