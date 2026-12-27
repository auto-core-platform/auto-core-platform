import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTableRowDetailLink } from '@/components/data-table/data-table-row-link'
import { StatusBadge } from '@/components/status/StatusBadge'
import { PageNav } from '@/components/ui/page-nav'
import { Card, CardContent } from '@/components/ui/card'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useMySites } from '@/api/sites'
import { useVendorOpenOrders } from '@/api/vendors'
import type { VendorOpenOrder } from '@/api/types'
import { formatCurrency } from '@/lib/utils'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import { EmptyRow, LINK_CLASS, MissingValue, toNumber } from './vendor-detail-tabs'
import { lineNetCents } from '@/lib/unit-price'

const ALL_SITES = '_all'

function orderTotal(order: VendorOpenOrder) {
  return order.items.reduce((sum, item) => sum + lineNetCents(toNumber(item.quantity), toNumber(item.unit_cost)) / 100, 0)
}

function OrderRow({ order }: { order: VendorOpenOrder }) {
  const { t } = useTranslation(['finance', 'common'])
  const date = parseLocalDate(order.createdAt)

  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='whitespace-nowrap font-medium'>
        <DataTableRowDetailLink
          href={`/purchase-orders/${order.id}`}
          accessibleName={t('vendors.detail.openOrderAria', { ns: 'finance', number: order.order_number })}
          className={LINK_CLASS}
        >
          {order.order_number}
        </DataTableRowDetailLink>
      </TableCell>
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

type OrderScope = 'open' | 'all'

function OrderScopeToggle({ value, onChange }: { value: OrderScope; onChange: (value: OrderScope) => void }) {
  const { t } = useTranslation('finance')
  return (
    <ToggleGroup
      type='single'
      variant='outline'
      value={value}
      // Radix reports '' when the active item is pressed again: keep the current scope.
      onValueChange={(next) => next && onChange(next as OrderScope)}
      aria-label={t('vendors.detail.ordersScopeAria')}
    >
      <ToggleGroupItem value='open'>{t('vendors.detail.ordersScopeOpen')}</ToggleGroupItem>
      <ToggleGroupItem value='all'>{t('vendors.detail.ordersScopeAll')}</ToggleGroupItem>
    </ToggleGroup>
  )
}

function OrderPager({
  page,
  pageCount,
  onPage,
}: {
  page: number
  pageCount: number
  onPage: (page: number) => void
}) {
  if (pageCount <= 1) return null
  return (
    <div className='flex flex-wrap items-center justify-end gap-2 p-3'>
      <PageNav page={page} pageCount={pageCount} onPage={onPage} />
    </div>
  )
}

export function VendorOpenOrdersTab({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation(['finance', 'common'])
  const [page, setPage] = useState(1)
  const [siteId, setSiteId] = useState(ALL_SITES)
  const [scope, setScope] = useState<OrderScope>('open')
  const { data, isLoading, error } = useVendorOpenOrders(vendorId, page, siteId === ALL_SITES ? null : siteId, scope)
  const orders = data?.data ?? []
  const pageCount = data?.meta.pageCount ?? 0

  // The list can shrink while a later page is open: fall back to the last page.
  useEffect(() => {
    if (pageCount > 0 && page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  const changeSite = (value: string) => {
    setSiteId(value)
    setPage(1)
  }

  const changeScope = (value: OrderScope) => {
    setScope(value)
    setPage(1)
  }

  return (
    <Card data-testid='vendor-open-orders'>
      <CardContent className='p-0'>
        <div className='flex flex-wrap items-center gap-2 p-3'>
          <OrderScopeToggle value={scope} onChange={changeScope} />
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
              <EmptyRow colSpan={5}>{t(scope === 'all' ? 'vendors.detail.noOrdersAll' : 'vendors.detail.noActiveOrders', { ns: 'finance' })}</EmptyRow>
            )}
          </TableBody>
        </Table>
        {data && data.meta.totalCount > 0 && (
          <OrderPager page={page} pageCount={data.meta.pageCount} onPage={setPage} />
        )}
      </CardContent>
    </Card>
  )
}
