import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { EmptyValue } from '@/components/ui/empty-value'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatCurrency } from '@/lib/utils'
import { ClickableRow } from './ClickableRow'
import type { CustomerDetailResponse } from './customer-detail-model'
import { buildCustomerInvoiceRows, type CustomerInvoiceRow } from './customer-invoice-rows'
import { useCustomerInvoiceHistory, type CustomerInvoiceHistory } from './useCustomerInvoiceHistory'
import { useCustomerOpenInvoices, type CustomerOpenInvoices } from './useCustomerOpenInvoices'

type ListProps = {
  rows: CustomerInvoiceRow[]
  openState: CustomerOpenInvoices['state']
  emptyText: string
}

function OpenAmount({ row, state }: { row: CustomerInvoiceRow; state: ListProps['openState'] }) {
  if (state === 'loading') return <span className='text-muted-foreground'>…</span>
  if (row.open === null) return <EmptyValue />
  return <span className='font-semibold tabular-nums'>{formatCurrency(row.open, row.currency)}</span>
}

function DueDate({ row }: { row: CustomerInvoiceRow }) {
  const { t } = useTranslation('customers')
  if (!row.due) return <EmptyValue />
  if (!row.overdue) return <span className='whitespace-nowrap'>{row.due}</span>
  return (
    <span className='inline-flex flex-wrap items-center gap-x-2 gap-y-1'>
      <span className='whitespace-nowrap font-medium text-destructive'>{row.due}</span>
      <StatusBadge status='OVERDUE' label={t('detail.invoices.overdue')} />
    </span>
  )
}

const rowTone = (row: CustomerInvoiceRow) => (row.overdue ? 'border-l-4 border-l-destructive' : undefined)

function InvoiceCards({ rows, openState, emptyText }: ListProps) {
  const { t } = useTranslation('customers')
  if (rows.length === 0) return <p className='px-4 py-6 text-center text-sm text-muted-foreground'>{emptyText}</p>

  return (
    <ul data-testid='customer-invoices-mobile-list' className='divide-y divide-border'>
      {rows.map((row) => (
        <li key={row.id} className={rowTone(row)}>
          <Link
            to={`/sales/invoices/${row.id}`}
            aria-label={t('detail.aria.openInvoice', { number: row.number || row.id })}
            className='block space-y-1.5 px-4 py-3 text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='font-medium'>{row.number || t('detail.tables.invoiceDraft')}</span>
              <StatusBadge status={row.status} />
            </div>
            <dl className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'>
              <dt className='text-muted-foreground'>{t('detail.invoices.due')}</dt>
              <dd className='text-right'><DueDate row={row} /></dd>
              {openState !== 'hidden' && (
                <>
                  <dt className='text-muted-foreground'>{t('detail.invoices.open')}</dt>
                  <dd className='text-right'><OpenAmount row={row} state={openState} /></dd>
                </>
              )}
              <dt className='text-muted-foreground'>{t('detail.tables.total')}</dt>
              <dd className='text-right tabular-nums'>{formatCurrency(row.total, row.currency)}</dd>
            </dl>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function InvoiceTable({ rows, openState, emptyText }: ListProps) {
  const { t } = useTranslation('customers')
  const showOpen = openState !== 'hidden'

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('detail.tables.invoiceNumber')}</TableHead>
          <TableHead>{t('detail.invoices.due')}</TableHead>
          <TableHead>{t('detail.tables.status')}</TableHead>
          <TableHead className='text-right'>{t('detail.tables.total')}</TableHead>
          {showOpen && <TableHead className='text-right'>{t('detail.invoices.open')}</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <ClickableRow
            key={row.id}
            to={`/sales/invoices/${row.id}`}
            ariaLabel={t('detail.aria.openInvoice', { number: row.number || row.id })}
            className={rowTone(row)}
          >
            <TableCell className='whitespace-nowrap'>
              {/* The invoice date sits under the number: a column of its own pushes "open" off a tablet. */}
              <span className='block font-medium'>{row.number || t('detail.tables.invoiceDraft')}</span>
              <span className='block text-xs text-muted-foreground'>{row.date}</span>
            </TableCell>
            <TableCell><DueDate row={row} /></TableCell>
            <TableCell><StatusBadge status={row.status} /></TableCell>
            <TableCell className='whitespace-nowrap text-right tabular-nums'>{formatCurrency(row.total, row.currency)}</TableCell>
            {showOpen && (
              <TableCell className='whitespace-nowrap text-right'><OpenAmount row={row} state={openState} /></TableCell>
            )}
          </ClickableRow>
        ))}
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={showOpen ? 5 : 4} className='py-4 text-center text-muted-foreground'>{emptyText}</TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
}

function OpenTotals({ totals }: { totals: NonNullable<CustomerOpenInvoices['totals']> }) {
  const { t } = useTranslation('customers')
  return (
    <div data-testid='customer-invoices-totals' className='space-y-1 border-t px-4 py-3 text-sm'>
      <p className='flex justify-between gap-3 font-semibold'>
        <span>{t('detail.invoices.openTotal')}</span>
        <span className='tabular-nums'>{formatCurrency(totals.open)}</span>
      </p>
      {totals.overdue > 0 && (
        <p className='flex justify-between gap-3 text-destructive'>
          <span>{t('detail.invoices.overdueTotal')}</span>
          <span className='tabular-nums'>{formatCurrency(totals.overdue)}</span>
        </p>
      )}
    </div>
  )
}

function OpenLoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('customers')
  return (
    <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-2'>
      <p role='alert' className='text-sm text-destructive'>{t('detail.invoices.openLoadFailed')}</p>
      <Button type='button' variant='outline' className='max-sm:min-h-11' data-action-exempt='ui-state' onClick={onRetry}>
        {t('detail.invoices.retry')}
      </Button>
    </div>
  )
}

function HistoryMore({ history }: { history: CustomerInvoiceHistory }) {
  const { t } = useTranslation('customers')
  const { hasMore, isLoadingMore, loadFailed, loadMore } = history
  if (!hasMore && !loadFailed) return null
  return (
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
  )
}

/** Invoice history of one customer: due date for everyone, open amounts and totals with the finance permission. */
export function CustomerInvoicesTab({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const history = useCustomerInvoiceHistory(customer)
  const openInvoices = useCustomerOpenInvoices(customer.id)
  const [onlyOpenChosen, setOnlyOpen] = useState(false)
  const isMobile = useIsMobile()
  const ready = openInvoices.state === 'ready'
  const onlyOpen = ready && onlyOpenChosen
  const rows = buildCustomerInvoiceRows(history.invoices, openInvoices.items, onlyOpen)
  const List = isMobile ? InvoiceCards : InvoiceTable

  return (
    <Card>
      <CardContent className='p-0'>
        {history.totalCount > 0 && (
          <div className='flex flex-wrap items-center justify-between gap-2 px-4 py-2'>
            <p data-testid='customer-invoices-count' className='text-sm text-muted-foreground'>
              {onlyOpen ? null : t('detail.tables.invoicesCount', { shown: rows.length, total: history.totalCount })}
            </p>
            {ready && (
              <Button
                type='button'
                variant={onlyOpen ? 'default' : 'outline'}
                className='max-sm:min-h-11'
                aria-pressed={onlyOpen}
                data-action-exempt='ui-state'
                onClick={() => setOnlyOpen(!onlyOpen)}
              >
                {t('detail.invoices.onlyOpen')}
              </Button>
            )}
          </div>
        )}
        {openInvoices.state === 'error' && <OpenLoadFailed onRetry={openInvoices.retry} />}
        <List
          rows={rows}
          openState={openInvoices.state}
          emptyText={t(onlyOpen ? 'detail.invoices.noOpen' : 'detail.tables.noRecentInvoices')}
        />
        {openInvoices.totals && <OpenTotals totals={openInvoices.totals} />}
        {/* Open items pulled in from later pages can already complete the list. */}
        {!onlyOpen && rows.length < history.totalCount && <HistoryMore history={history} />}
      </CardContent>
    </Card>
  )
}
