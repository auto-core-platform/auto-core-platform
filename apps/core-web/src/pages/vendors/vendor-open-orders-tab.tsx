import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useMySites } from '@/api/sites'
import { useVendorOpenOrders } from '@/api/vendors'
import type { VendorOpenOrder } from '@/api/types'
import { formatCurrency } from '@/lib/utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import { EmptyRow, MissingValue, toNumber } from './vendor-detail-tabs'

const ALL_SITES = '_all'

function orderTotal(order: VendorOpenOrder) {
  return order.items.reduce((sum, item) => sum + toNumber(item.quantity) * toNumber(item.unit_cost), 0)
}

function OrderRow({ order }: { order: VendorOpenOrder }) {
  const { t } = useTranslation(['finance', 'common'])
  const navigate = useNavigate()
  const date = parseLocalDate(order.createdAt)
  const open = () => navigate(`/purchase-orders/${order.id}`)

  return (
    <TableRow
      className='cursor-pointer hover:bg-accent/50'
      onClick={open}
      tabIndex={0}
      role='button'
      aria-label={t('vendors.detail.openOrderAria', { ns: 'finance', number: order.order_number })}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open()
        }
      }}
    >
      <TableCell className='font-medium'>{order.order_number}</TableCell>
      <TableCell className='max-sm:hidden'>{date ? formatDate(date) : <MissingValue />}</TableCell>
      <TableCell>{order.site?.name ?? <MissingValue />}</TableCell>
      <TableCell><StatusBadge status={order.status} /></TableCell>
      <TableCell className='text-right'>{formatCurrency(orderTotal(order))}</TableCell>
    </TableRow>
  )
}

function OrderSiteFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation(['finance', 'common'])
  const { data: sites = [] } = useMySites()
  if (sites.length < 2) return null

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className='w-full sm:w-64' aria-label={t('vendors.detail.siteFilterAria', { ns: 'finance' })}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_SITES}>{t('vendors.detail.allSites', { ns: 'finance' })}</SelectItem>
        {sites.map((site) => (
          <SelectItem key={site.id} value={site.id}>
            {site.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function OrderPager({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number
  pageCount: number
  total: number
  onPage: (page: number) => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  return (
    <div className='flex flex-wrap items-center justify-between gap-2 p-3'>
      <span className='text-sm text-muted-foreground'>
        {t('vendors.detail.ordersTotal', { ns: 'finance', count: total })}
      </span>
      {pageCount > 1 && (
        <div className='flex items-center gap-2'>
          <Button variant='outline' size='sm' className='max-sm:min-h-11' disabled={page <= 1} onClick={() => onPage(page - 1)}>
            {t('dataTable.previous', { ns: 'common' })}
          </Button>
          <span className='text-sm'>
            {t('dataTable.page', { ns: 'common' })} {page} {t('dataTable.of', { ns: 'common' })} {pageCount}
          </span>
          <Button variant='outline' size='sm' className='max-sm:min-h-11' disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
            {t('dataTable.next', { ns: 'common' })}
          </Button>
        </div>
      )}
    </div>
  )
}

export function VendorOpenOrdersTab({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation(['finance', 'common'])
  const [page, setPage] = useState(1)
  const [siteId, setSiteId] = useState(ALL_SITES)
  const { data, isLoading, error } = useVendorOpenOrders(vendorId, page, siteId === ALL_SITES ? null : siteId)
  const orders = data?.data ?? []

  const changeSite = (value: string) => {
    setSiteId(value)
    setPage(1)
  }

  return (
    <Card data-testid='vendor-open-orders'>
      <CardContent className='p-0'>
        <div className='p-3'>
          <OrderSiteFilter value={siteId} onChange={changeSite} />
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.orderNumber', { ns: 'finance' })}</TableHead>
              <TableHead className='max-sm:hidden'>{t('columns.date', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.site', { ns: 'finance' })}</TableHead>
              <TableHead>{t('columns.status', { ns: 'finance' })}</TableHead>
              <TableHead className='text-right'>{t('columns.total', { ns: 'finance' })}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
            {error && <EmptyRow colSpan={5}>{t('vendors.detail.ordersLoadFailed', { ns: 'finance' })}</EmptyRow>}
            {!error && isLoading && <EmptyRow colSpan={5}>{t('shared.loading', { ns: 'finance' })}</EmptyRow>}
            {!error && !isLoading && orders.length === 0 && (
              <EmptyRow colSpan={5}>{t('vendors.detail.noActiveOrders', { ns: 'finance' })}</EmptyRow>
            )}
          </TableBody>
        </Table>
        {data && data.meta.totalCount > 0 && (
          <OrderPager page={page} pageCount={data.meta.pageCount} total={data.meta.totalCount} onPage={setPage} />
        )}
      </CardContent>
    </Card>
  )
}
