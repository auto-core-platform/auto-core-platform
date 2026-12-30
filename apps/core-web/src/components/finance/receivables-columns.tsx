import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { CustomerStatementButton } from '@/components/finance/customer-statement'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { Badge } from '@/components/ui/badge'
import type { ReceivableCustomerRow, ReceivableRow } from '@/api/receivables'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { ReceivableFlagCell } from './receivable-flag-cell'
import { ReceivableLastContact, ReceivableReachCell } from './receivable-contact-cells'

const amount = (value: string, currency = 'EUR') => formatCurrency(Number(value), currency)

function dunningColumn(t: TFunction<'finance'>): ColumnDef<ReceivableRow> {
  return {
    id: 'dunning',
    enableSorting: false,
    meta: { mobile: 'additional' },
    header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.dunning')} />,
    cell: ({ row }) => (
      <div className='flex flex-wrap items-center gap-1'>
        {row.original.dunningLevel ? <Badge variant='secondary'>{t('dunning.level', { level: row.original.dunningLevel })}</Badge> : null}
        {row.original.dunningBlocked ? <Badge variant='outline'>{t('dunning.block.active')}</Badge> : null}
        {row.original.dunningLevel || row.original.dunningBlocked ? null : <span>–</span>}
      </div>
    ),
  }
}

function flagColumn(t: TFunction<'finance'>, onFlag: InvoiceColumnOptions['onFlag']): ColumnDef<ReceivableRow> {
  return {
    id: 'flag',
    enableSorting: false,
    meta: { mobile: 'additional' },
    header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.flag')} />,
    cell: ({ row }) => <ReceivableFlagCell row={row.original} onFlag={onFlag} />,
  }
}

type InvoiceColumnOptions = { dunning?: boolean; site?: boolean; company?: boolean; onFlag?: (row: ReceivableRow) => void }

/** Off by default; the columns menu turns it on. */
function optionalColumn(
  id: string,
  title: string,
  value: (row: ReceivableRow) => string,
  display: (row: ReceivableRow) => string,
  numeric = false,
): ColumnDef<ReceivableRow> {
  return {
    id,
    accessorFn: value,
    enableSorting: false,
    meta: { mobile: 'additional', label: title, defaultHidden: true, numeric },
    header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
    cell: ({ row }) => <span>{display(row.original)}</span>,
  }
}

const day = (value: string | null) => (value ? formatDateShort(value) : '–')

/** Site or company of the invoice; shown from the start, unlike the other optional columns. */
function nameColumn(id: 'site' | 'company', title: string, name: (row: ReceivableRow) => string | null): ColumnDef<ReceivableRow> {
  const value = (row: ReceivableRow) => name(row) ?? '–'
  return { ...optionalColumn(id, title, value, value), meta: { mobile: 'additional', label: title } }
}

export function invoiceColumns(
  t: TFunction<'finance'>,
  options: InvoiceColumnOptions = {},
): ColumnDef<ReceivableRow>[] {
  const columns: ColumnDef<ReceivableRow>[] = [
    {
      id: 'invoiceNumber',
      accessorFn: (row) => row.invoiceNumber ?? '',
      enableHiding: false,
      meta: { mobile: 'title' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.invoiceNumber')} />,
      cell: ({ row }) => (
        <div className='flex flex-wrap items-center gap-1 font-medium'>
          <Link
            className='underline-offset-2 hover:underline'
            to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', row.original.id)}
            onClick={(event) => event.stopPropagation()}
          >
            {row.original.invoiceNumber ?? t('receivables.draftNumber')}
          </Link>
          {row.original.paymentUnderReview ? <Badge variant='secondary'>{t('receivables.flags.underReview')}</Badge> : null}
          {row.original.overpayment ? <Badge variant='secondary'>{t('receivables.flags.overpayment')}</Badge> : null}
        </div>
      ),
    },
    {
      id: 'customer',
      accessorFn: (row) => row.customerName,
      enableHiding: false,
      meta: { mobile: 'subtitle' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.customer')} />,
      cell: ({ row }) => (
        <Link
          className='underline-offset-2 hover:underline'
          to={APP_ROUTE_PATHS.customerDetail.replace(':id', row.original.customerId)}
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.customerName}
        </Link>
      ),
    },
    optionalColumn('invoiceDate', t('receivables.columns.invoiceDate'), (row) => row.invoiceDate, (row) => day(row.invoiceDate)),
    {
      id: 'dueDate',
      accessorFn: (row) => row.dueDate,
      meta: { mobile: 'details' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.dueDate')} />,
      cell: ({ row }) => <span>{formatDateShort(row.original.dueDate)}</span>,
    },
    {
      id: 'daysOverdue',
      accessorFn: (row) => row.daysOverdue,
      meta: { mobile: 'additional', numeric: true },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.daysOverdue')} />,
      cell: ({ row }) => <span>{row.original.daysOverdue > 0 ? t('receivables.days', { count: row.original.daysOverdue }) : '–'}</span>,
    },
    {
      id: 'bucket',
      enableSorting: false,
      meta: { mobile: 'status' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.bucket')} />,
      cell: ({ row }) => (
        <Badge variant={row.original.bucket === 'NOT_DUE' ? 'secondary' : 'destructive'}>
          {t(`receivables.buckets.${row.original.bucket}`)}
        </Badge>
      ),
    },
    optionalColumn('gross', t('receivables.columns.gross'), (row) => row.gross, (row) => amount(row.gross, row.currency), true),
    optionalColumn('paid', t('receivables.columns.paid'), (row) => row.paid, (row) => amount(row.paid, row.currency), true),
    optionalColumn(
      'lastPaymentDate',
      t('receivables.columns.lastPaymentDate'),
      (row) => row.lastPaymentDate ?? '–',
      (row) => day(row.lastPaymentDate),
    ),
    {
      id: 'outstanding',
      accessorFn: (row) => row.outstanding,
      meta: { mobile: 'trailing', numeric: true },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.outstanding')} />,
      cell: ({ row }) => <OutstandingCell row={row.original} t={t} />,
    },
  ]
  // In front of the amount, which stays the last column.
  if (options.site) columns.splice(-1, 0, nameColumn('site', t('receivables.columns.site'), (row) => row.siteName))
  if (options.company) columns.splice(-1, 0, nameColumn('company', t('receivables.columns.company'), (row) => row.legalEntityName))
  columns.splice(-1, 0, flagColumn(t, options.onFlag))
  if (options.dunning) columns.splice(-1, 0, dunningColumn(t))
  return columns
}

/** A credit row shows "Guthaben x €" instead of "0,00": it is not an open item. */
function OutstandingCell({ row, t }: { row: ReceivableRow; t: TFunction<'finance'> }) {
  if (Number(row.customerCredit) > 0) {
    return (
      <span className='font-medium' data-testid='receivable-credit-amount'>
        {t('receivables.creditAmount', { amount: amount(row.customerCredit, row.currency) })}
        {row.payoutOpen ? <span className='block text-xs text-destructive'>{t('receivables.payoutOpen')}</span> : null}
      </span>
    )
  }
  return (
    <span className='font-medium'>
      {amount(row.outstanding, row.currency)}
      {Number(row.paid) > 0 || Number(row.credited) > 0 ? (
        <span className='block whitespace-nowrap text-xs font-normal text-muted-foreground' data-testid='receivable-of-gross'>
          {t('receivables.ofGross', { amount: amount(row.gross, row.currency) })}
        </span>
      ) : null}
    </span>
  )
}

/** Reach, latest call (AUT-4207). */
function contactColumns(t: TFunction<'finance'>): ColumnDef<ReceivableCustomerRow & { id: string }>[] {
  return [
    {
      id: 'reach',
      enableSorting: false,
      meta: { mobile: 'details' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.reach')} />,
      cell: ({ row }) => <ReceivableReachCell phone={row.original.phone} email={row.original.email} />,
    },
    {
      id: 'lastContact',
      enableSorting: false,
      meta: { mobile: 'additional', mobileWide: true, label: t('receivables.columns.lastContact') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.lastContact')} />,
      cell: ({ row }) => <ReceivableLastContact contact={row.original.lastContact} />,
    },
  ]
}

export function customerColumns(
  t: TFunction<'finance'>,
  renderActions?: (row: ReceivableCustomerRow) => ReactNode,
): ColumnDef<ReceivableCustomerRow & { id: string }>[] {
  const columns: ColumnDef<ReceivableCustomerRow & { id: string }>[] = [
    {
      id: 'customer',
      enableSorting: false,
      meta: { mobile: 'title' },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.customer')} />,
      cell: ({ row }) => (
        <Link
          className='font-medium underline-offset-2 hover:underline'
          to={APP_ROUTE_PATHS.customerDetail.replace(':id', row.original.customerId)}
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.customerName}
        </Link>
      ),
    },
    {
      id: 'invoiceCount',
      enableSorting: false,
      meta: { mobile: 'additional', numeric: true, label: t('receivables.columns.invoiceCount') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.invoiceCount')} />,
      cell: ({ row }) => <span>{row.original.invoiceCount}</span>,
    },
    {
      id: 'oldestDue',
      enableSorting: false,
      meta: { mobile: 'additional', label: t('receivables.columns.oldestDue') },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.oldestDue')} />,
      cell: ({ row }) => <span>{row.original.oldestDueDate ? formatDateShort(row.original.oldestDueDate) : '–'}</span>,
    },
    {
      id: 'overdueTotal',
      enableSorting: false,
      meta: { mobile: 'status', numeric: true },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.overdueTotal')} />,
      cell: ({ row }) => <span className='text-destructive'>{amount(row.original.overdueTotal)}</span>,
    },
    {
      id: 'openTotal',
      accessorFn: (row) => row.openTotal,
      meta: { mobile: 'trailing', numeric: true },
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('receivables.columns.openTotal')} />,
      cell: ({ row }) => <span className='font-medium'>{amount(row.original.openTotal)}</span>,
    },
    ...contactColumns(t),
    {
      id: 'actions',
      enableSorting: false,
      header: () => null,
      cell: ({ row }) => (
        <div className='flex flex-wrap items-center justify-end gap-2'>
          {renderActions?.(row.original)}
          <CustomerStatementButton customerId={row.original.customerId} />
        </div>
      ),
    },
  ]
  return columns
}
