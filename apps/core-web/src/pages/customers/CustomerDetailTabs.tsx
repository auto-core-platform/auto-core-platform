import type { ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useIsMobile } from '@/hooks/use-mobile'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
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
import { formatDate, formatIsoDateOnly } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { LegacyHistoryTabContent } from '@/features/legacy-history/LegacyHistoryTab'
import { useLegacyDocuments } from '@/api/legacy-documents'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { useLegacyOpenItemCustomerSummary } from '@/api/useLegacyOpenItems'
import { canReadCustomerConsent } from '@/features/actions/action-role-predicates'
import { canReadLegacyOpenItems } from '@/lib/legacy-open-items-access'
import { EmptyValue, ValueOrDash } from '@/components/ui/empty-value'
import { MobileOrderCard } from '@/pages/vehicles/VehicleOrderTabs'
import { useCustomerInvoiceHistory } from './useCustomerInvoiceHistory'
import { CustomerActivityTimeline } from './CustomerActivityTimeline'
import { CustomerConsentPanel } from './CustomerConsentPanel'
import { formatVehiclePartyRole } from '@/pages/vehicles/vehicle-party-model'
import {
  buildCustomerVehicleRows,
  getActiveOrders,
  toNumber,
  type CustomerDetailResponse,
  type CustomerVehicleRow,
} from './customer-detail-model'

function ClickableRow({ to, ariaLabel, children }: { to: string; ariaLabel: string; children: ReactNode }) {
  const navigate = useNavigate()

  return (
    <TableRow
      className='cursor-pointer hover:bg-accent/50'
      onClick={() => navigate(to)}
      tabIndex={0}
      role='button'
      aria-label={ariaLabel}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          navigate(to)
        }
      }}
    >
      {children}
    </TableRow>
  )
}

function VehicleRow({ to, ariaLabel, children }: { to: string | null; ariaLabel: string; children: ReactNode }) {
  if (!to) return <TableRow>{children}</TableRow>
  return <ClickableRow to={to} ariaLabel={ariaLabel}>{children}</ClickableRow>
}

function ActiveOrdersTable({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const activeOrders = getActiveOrders(customer)
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <Card>
        <CardContent className='p-0'>
          {activeOrders.length === 0 ? (
            <p className='py-4 text-center text-sm text-muted-foreground'>{t('detail.tables.noActiveOrders')}</p>
          ) : (
            <ul data-testid='customer-orders-mobile-list' className='divide-y divide-border'>
              {activeOrders.map((order) => {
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
                    total={formatCurrency(order.total)}
                  />
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent className='p-0'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('detail.tables.orderNumber')}</TableHead>
              <TableHead>{t('detail.tables.type')}</TableHead>
              <TableHead>{t('detail.tables.date')}</TableHead>
              <TableHead>{t('detail.tables.status')}</TableHead>
              <TableHead className='text-right'>{t('detail.tables.total')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {activeOrders.map((order) => (
              <ClickableRow
                key={`${order.type}-${order.id}`}
                to={order.type === 'Service' ? `/workshop/orders/${order.id}` : `/sales-orders/${order.id}`}
                ariaLabel={
                  order.type === 'Service'
                    ? t('detail.aria.openServiceOrder', { number: order.number })
                    : t('detail.aria.openSalesOrder', { number: order.number })
                }
              >
                <TableCell className='font-medium'>{order.number}</TableCell>
                <TableCell>{t(order.type === 'Sales' ? 'detail.orderTypes.sales' : 'detail.orderTypes.service')}</TableCell>
                <TableCell>{formatDate(order.date)}</TableCell>
                <TableCell><StatusBadge status={order.status} /></TableCell>
                <TableCell className='text-right'>{formatCurrency(order.total)}</TableCell>
              </ClickableRow>
            ))}
            {activeOrders.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className='text-center py-4 text-muted-foreground'>{t('detail.tables.noActiveOrders')}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

function InvoicesTable({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const { invoices, totalCount, hasMore, isLoadingMore, loadFailed, loadMore } = useCustomerInvoiceHistory(customer)

  return (
    <Card>
      <CardContent className='p-0'>
        {totalCount > 0 && (
          <p data-testid='customer-invoices-count' className='px-4 py-2 text-sm text-muted-foreground'>
            {t('detail.tables.invoicesCount', { shown: invoices.length, total: totalCount })}
          </p>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('detail.tables.invoiceNumber')}</TableHead>
              <TableHead>{t('detail.tables.date')}</TableHead>
              <TableHead>{t('detail.tables.status')}</TableHead>
              <TableHead className='text-right'>{t('detail.tables.total')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invoices.map((invoice) => (
              <ClickableRow
                key={invoice.id}
                to={`/sales/invoices/${invoice.id}`}
                ariaLabel={t('detail.aria.openInvoice', {
                  number: invoice.invoice_number || invoice.id,
                })}
              >
                <TableCell className='font-medium'>{invoice.invoice_number || t('detail.tables.invoiceDraft')}</TableCell>
                <TableCell>{formatDate(invoice.date)}</TableCell>
                <TableCell><StatusBadge status={invoice.status} /></TableCell>
                <TableCell className='text-right'>{formatCurrency(toNumber(invoice.total_gross))}</TableCell>
              </ClickableRow>
            ))}
            {invoices.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className='text-center py-4 text-muted-foreground'>{t('detail.tables.noRecentInvoices')}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {(hasMore || loadFailed) && (
          <div className='flex flex-col items-center gap-2 p-3'>
            {hasMore && (
              <Button
                type='button'
                variant='outline'
                className='max-sm:min-h-11'
                data-action-exempt='ui-state'
                disabled={isLoadingMore}
                onClick={loadMore}
              >
                {t('detail.tables.invoicesLoadMore')}
              </Button>
            )}
            {loadFailed && (
              <p role='alert' className='text-sm text-destructive'>{t('detail.tables.invoicesLoadFailed')}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function PartyValidity({ row }: { row: CustomerVehicleRow }) {
  const { t } = useTranslation('customers')
  if (!row.valid_from) {
    return <EmptyValue />
  }
  if (row.valid_to) {
    return <>{t('detail.validity.closed', { from: formatIsoDateOnly(row.valid_from), to: formatIsoDateOnly(row.valid_to) })}</>
  }
  return <>{t('detail.validity.open', { from: formatIsoDateOnly(row.valid_from) })}</>
}

function MobileVehicleItem({ to, ariaLabel, children }: { to: string | null; ariaLabel: string; children: ReactNode }) {
  const className = 'block space-y-1.5 px-4 py-3 text-sm'
  if (!to) return <div className={className}>{children}</div>
  return (
    <Link
      to={to}
      aria-label={ariaLabel}
      className={`${className} hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring`}
    >
      {children}
    </Link>
  )
}

function VehiclesMobileList({ rows, canOpen }: { rows: CustomerVehicleRow[]; canOpen: boolean }) {
  const { t } = useTranslation('customers')

  return (
    <ul data-testid='customer-vehicles-mobile-list' className='divide-y divide-border'>
      {rows.map((row) => (
        <li key={row.key}>
          <MobileVehicleItem
            to={canOpen ? `/vehicles/${row.vehicle.id}` : null}
            ariaLabel={t('detail.aria.openVehicle', {
              make: row.vehicle.make,
              model: row.vehicle.model,
            })}
          >
            <div className='flex items-baseline justify-between gap-2'>
              <span className='font-medium text-foreground'>
                {row.vehicle.make} {row.vehicle.model}
              </span>
              <span className='text-xs text-muted-foreground'>
                {row.is_active ? t('detail.partyStatus.active') : t('detail.partyStatus.ended')}
              </span>
            </div>
            <div className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
              <span>
                {t('detail.tables.plate')}:{' '}
                <span className='text-foreground'><ValueOrDash value={row.vehicle.plate} /></span>
              </span>
              <span className='break-all'>
                {t('detail.tables.vin')}:{' '}
                <span className='text-foreground'><ValueOrDash value={row.vin} /></span>
              </span>
              <span>
                {t('detail.tables.role')}:{' '}
                <span className='text-foreground'>{formatVehiclePartyRole(row.role)}</span>
              </span>
              <span>
                {t('detail.tables.validity')}:{' '}
                <span className='text-foreground'><PartyValidity row={row} /></span>
              </span>
            </div>
          </MobileVehicleItem>
        </li>
      ))}
    </ul>
  )
}

function AddVehicleButton({ customerId }: { customerId: string }) {
  const actionNavigation = useRecordActionNavigation()
  const access = useAccess()
  const { addVehicle } = createCustomerPageActions(useTranslation('customers').t)
  return (
    <RegistryActionButton
      variant='outline'
      className='max-sm:min-h-11'
      action={addVehicle}
      record={{ id: customerId }}
      runContext={actionNavigation}
      access={access}
    />
  )
}

function VehiclesTab({ customerId, rows }: { customerId: string; rows: CustomerVehicleRow[] }) {
  return (
    <div className='space-y-3'>
      <div className='flex justify-end'>
        <AddVehicleButton customerId={customerId} />
      </div>
      <VehiclesTable rows={rows} />
    </div>
  )
}

function VehiclesTable({ rows }: { rows: CustomerVehicleRow[] }) {
  const { t } = useTranslation('customers')
  const canOpen = can(useAccess(), 'vehicle.read')
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <Card>
        <CardContent className='p-0'>
          {rows.length === 0 ? (
            <p className='px-4 py-6 text-center text-sm text-muted-foreground'>
              {t('detail.tables.noVehiclesRegistered')}
            </p>
          ) : (
            <VehiclesMobileList rows={rows} canOpen={canOpen} />
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent className='p-0'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('detail.tables.makeModel')}</TableHead>
              <TableHead>{t('detail.tables.plate')}</TableHead>
              <TableHead>{t('detail.tables.vin')}</TableHead>
              <TableHead>{t('detail.tables.role')}</TableHead>
              <TableHead>{t('detail.tables.validity')}</TableHead>
              <TableHead>{t('detail.tables.partyStatus')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <VehicleRow
                key={row.key}
                to={canOpen ? `/vehicles/${row.vehicle.id}` : null}
                ariaLabel={t('detail.aria.openVehicle', {
                  make: row.vehicle.make,
                  model: row.vehicle.model,
                })}
              >
                <TableCell className='font-medium'>{row.vehicle.make} {row.vehicle.model}</TableCell>
                <TableCell><ValueOrDash value={row.vehicle.plate} /></TableCell>
                <TableCell><ValueOrDash value={row.vin} /></TableCell>
                <TableCell>{formatVehiclePartyRole(row.role)}</TableCell>
                <TableCell><PartyValidity row={row} /></TableCell>
                <TableCell>{row.is_active ? t('detail.partyStatus.active') : t('detail.partyStatus.ended')}</TableCell>
              </VehicleRow>
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className='text-center py-4 text-muted-foreground'>
                  {t('detail.tables.noVehiclesRegistered')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

const VALID_TABS = new Set(['activity', 'orders', 'invoices', 'vehicles', 'consent', 'history'])

/** A `?tab=` that is unknown or not offered to this member falls back to the activity tab. */
function resolveActiveTab(rawTab: string | null, shown: { consent: boolean; history: boolean }) {
  if (!rawTab || !VALID_TABS.has(rawTab)) return 'activity'
  if (rawTab === 'consent' && !shown.consent) return 'activity'
  if (rawTab === 'history' && !shown.history) return 'activity'
  return rawTab
}

export function CustomerDetailTabs({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const access = useAccess()
  const openItems = useLegacyOpenItemCustomerSummary(customer.id, canReadLegacyOpenItems(access))
  const hasLegacyOpenItems = (openItems.data?.count ?? 0) > 0
  const legacyDocs = useLegacyDocuments({ customerId: customer.id })
  // An empty prior-system history is no tab; while loading or failed it stays, so it never flickers away.
  const showHistory =
    hasLegacyOpenItems || !legacyDocs.isSuccess || legacyDocs.data?.pages.some((page) => (page.data?.length ?? 0) > 0)
  const showConsent = canReadCustomerConsent(access)
  const activeTab = resolveActiveTab(rawTab, { consent: showConsent, history: Boolean(showHistory) })

  const handleTabChange = (nextTab: string) => {
    const next = new URLSearchParams(searchParams)
    if (nextTab === 'activity') {
      next.delete('tab')
    } else {
      next.set('tab', nextTab)
    }
    setSearchParams(next, { replace: true })
  }

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange}>
      <TabsList className='flex h-auto min-h-9 w-full max-w-full flex-wrap gap-1 max-sm:flex-nowrap max-sm:justify-start max-sm:overflow-x-auto max-sm:[scrollbar-width:thin] max-sm:[&_[role=tab]]:min-h-11 max-sm:[&_[role=tab]]:shrink-0'>
        <TabsTrigger value='activity'>{t('detail.tabs.activity')}</TabsTrigger>
        <TabsTrigger value='orders'>{t('detail.tabs.activeOrders')}</TabsTrigger>
        <TabsTrigger value='invoices'>{t('detail.tabs.invoices')}</TabsTrigger>
        <TabsTrigger value='vehicles'>{t('detail.tabs.vehicles')}</TabsTrigger>
        {showConsent && <TabsTrigger value='consent'>{t('consent.tab')}</TabsTrigger>}
        {showHistory && <TabsTrigger value='history'>{t('legacyHistory.tab', { ns: 'common' })}</TabsTrigger>}
      </TabsList>

      <TabsContent value='activity' className='mt-4'>
        <CustomerActivityTimeline customerId={customer.id} />
      </TabsContent>

      <TabsContent value='orders' className='mt-4'>
        <ActiveOrdersTable customer={customer} />
      </TabsContent>

      <TabsContent value='invoices' className='mt-4'>
        <InvoicesTable customer={customer} />
      </TabsContent>

      <TabsContent value='vehicles' className='mt-4'>
        <VehiclesTab customerId={customer.id} rows={buildCustomerVehicleRows(customer)} />
      </TabsContent>

      <TabsContent value='consent' className='mt-4'>
        <CustomerConsentPanel
          customerId={customer.id}
          contactEmail={customer.email}
          contactPhone={customer.phone}
          existingControllerLegalEntityIds={customer.communication_controller_legal_entity_ids}
        />
      </TabsContent>

      {showHistory && <LegacyHistoryTabContent customerId={customer.id} openItemsHint={hasLegacyOpenItems} />}
    </Tabs>
  )
}
