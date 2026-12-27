import { Link } from 'react-router-dom'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import type { PaymentJournalRow } from '@/api/payment-journal'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { Badge } from '@/components/ui/badge'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort, formatDateTime } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

type Column = ColumnDef<PaymentJournalRow>
type Mobile = 'title' | 'subtitle' | 'status' | 'trailing' | 'details' | 'additional'

export function paymentJournalColumns(t: TFunction<'finance'>): Column[] {
  const column = (
    id: 'date' | 'invoice' | 'customer' | 'method' | 'amount' | 'reference' | 'user',
    mobile: Mobile,
    cell: (row: PaymentJournalRow) => React.ReactNode,
  ): Column => ({
    id,
    enableSorting: false,
    meta: { mobile, numeric: id === 'amount' },
    header: ({ column: header }) => <DataTableColumnHeader column={header} title={t(`paymentJournal.columns.${id}`)} />,
    cell: ({ row }) => cell(row.original),
  })
  return [
    column('date', 'details', (row) => (
      <div>
        <div>{formatDateShort(row.date)}</div>
        <div className='text-xs text-muted-foreground'>
          {t('paymentJournal.recordedAt', { at: formatDateTime(row.recordedAt) })}
        </div>
        {row.valueDate !== row.date ? (
          <div className='text-xs text-muted-foreground'>
            {t('paymentJournal.valueDate', { date: formatDateShort(row.valueDate) })}
          </div>
        ) : null}
      </div>
    )),
    column('invoice', 'title', (row) => (
      <Link
        className='inline-flex items-center font-medium underline-offset-2 hover:underline max-sm:min-h-11'
        to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', row.invoiceId)}
      >
        {row.invoiceNumber ?? '–'}
      </Link>
    )),
    column('customer', 'subtitle', (row) => row.customerName),
    column('method', 'status', (row) => (
      <div className='flex flex-wrap gap-1'>
        <Badge variant='secondary'>{t(`paymentJournal.methods.${row.method}`)}</Badge>
        {row.kind === 'REVERSAL' ? <Badge variant='destructive'>{t('paymentJournal.flags.reversal')}</Badge> : null}
        {row.reversed ? <Badge variant='outline'>{t('paymentJournal.flags.reversed')}</Badge> : null}
        {row.countsAsMoney ? null : <Badge variant='outline'>{t('paymentJournal.flags.notMoney')}</Badge>}
        {row.method === 'CREDIT_REFUND' ? (
          <Badge variant='outline'>
            {row.payoutWay
              ? t(`settlement.credit.ways.${row.payoutWay as 'CASH'}`)
              : t('settlement.credit.wayNotRecorded')}
          </Badge>
        ) : null}
      </div>
    )),
    column('amount', 'trailing', (row) => (
      <span className={row.countsAsMoney ? 'tabular-nums' : 'tabular-nums text-muted-foreground'}>
        {formatCurrency(Number(row.amount), row.currency)}
      </span>
    )),
    column('reference', 'additional', (row) => (
      <span className='break-words [overflow-wrap:anywhere]'>{[row.receiptNumber, row.reference].filter(Boolean).join(' · ') || '–'}</span>
    )),
    column('user', 'additional', (row) => row.userName ?? '–'),
  ]
}
