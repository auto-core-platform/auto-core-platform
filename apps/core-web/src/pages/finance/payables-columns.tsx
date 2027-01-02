import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { PurchaseInvoice } from '@/api/types'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DueCsvValues, OpenCsvValues, SkontoCsvValues } from '@/pages/purchase-bills/purchase-bill-csv'
import { PurchaseBillHoldMark, PurchaseBillPayableRest } from '@/features/purchase-bills/hold/PurchaseBillHoldMark'
import { MissingGoodsMark } from '@/pages/purchase-bills/MissingGoodsMark'
import { PurchaseBillDueBadge } from '@/pages/purchase-bills/PurchaseBillDueBadge'
import { getPayReason } from '@/pages/purchase-bills/purchase-bill-due'
import { useIsMobile } from '@/hooks/use-mobile'
import { parseLocalDate } from '@/lib/date-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { PayablesSkontoCell } from './payables-skonto-cell'

function DateCell({ value }: { value: string | null | undefined }) {
  const { t } = useTranslation('common')
  const date = parseLocalDate(value)
  return <span>{date ? formatDate(date) : t('placeholders.missing')}</span>
}

function VendorCell({ bill }: { bill: PurchaseInvoice }) {
  const { t } = useTranslation('common')
  const isPhone = useIsMobile()
  if (!bill.vendor) return <span>{t('placeholders.missing')}</span>
  // On a phone the name sits right above the bill number: as a link it caught taps meant for the bill (AUT-2770).
  if (isPhone) return <span>{bill.vendor.name}</span>
  return (
    <Link
      to={`/vendors/${bill.vendor.id}`}
      onClick={(event) => event.stopPropagation()}
      className='inline-flex min-h-11 items-center font-medium text-primary hover:underline'
    >
      {bill.vendor.name}
    </Link>
  )
}

function ReasonCell({ bill }: { bill: PurchaseInvoice }) {
  const { t } = useTranslation('finance')
  const reason = getPayReason(bill)
  if (!reason) return null
  const date = parseLocalDate(reason.date)
  const values = { date: date ? formatDate(date) : reason.date }
  const label = {
    overdue: () => t('payables.reason.overdue'),
    due: () => t('payables.reason.due', values),
    skonto: () => t('payables.reason.skonto', values),
  }[reason.kind]()
  return <span data-testid='payable-reason'>{label}</span>
}

/** Columns of the payables list; amounts are the server's open amount, never summed here (AUT-2587). */
export function usePayablesColumns(showReason: boolean): ColumnDef<PurchaseInvoice>[] {
  const { t } = useTranslation('finance')
  return useMemo(() => {
    const reasonColumn: ColumnDef<PurchaseInvoice> = {
      id: 'reason',
      meta: { mobile: 'additional' },
      enableSorting: false,
      header: t('payables.columns.reason'),
      cell: ({ row }) => <ReasonCell bill={row.original} />,
    }
    const columns: ColumnDef<PurchaseInvoice>[] = [
      {
        id: 'vendor',
        meta: { mobile: 'title' },
        enableSorting: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.vendor')} />,
        cell: ({ row }) => <VendorCell bill={row.original} />,
      },
      {
        accessorKey: 'vendor_invoice_number',
        meta: { mobile: 'subtitle', csv: { parts: [{ id: 'number', header: t('payables.columns.billNumber') }] } },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.billNumber')} />,
        cell: ({ row }) => (
          <span className='inline-flex flex-wrap items-center gap-2'>
            <span className='font-medium' data-csv-part='number'>
              {row.original.vendor_invoice_number}
            </span>
            <MissingGoodsMark bill={row.original} />
            <PurchaseBillHoldMark hold={row.original.hold} />
          </span>
        ),
      },
      {
        accessorKey: 'due_date',
        meta: {
          mobile: 'details',
          csv: {
            parts: [
              { id: 'due', header: t('payables.columns.dueDate') },
              { id: 'daysOverdue', header: t('receivables.columns.daysOverdue') },
            ],
          },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.dueDate')} />,
        cell: ({ row }) => (
          <div className='flex flex-col items-start gap-1'>
            <DateCell value={row.original.due_date} />
            <PurchaseBillDueBadge bill={row.original} />
            <DueCsvValues bill={row.original} />
          </div>
        ),
      },
      {
        accessorKey: 'open_amount',
        meta: {
          mobile: 'trailing',
          csv: {
            parts: [
              { id: 'open', header: t('payables.columns.openAmount') },
              { id: 'currency', header: t('legacyOpenItems.csv.currency') },
            ],
          },
        },
        enableSorting: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.openAmount')} />,
        cell: ({ row }) => (
          <div className='text-right font-medium' data-testid='payable-open-amount'>
            {formatCurrency(row.original.open_amount)}
            <PurchaseBillPayableRest hold={row.original.hold} />
            <OpenCsvValues bill={row.original} />
          </div>
        ),
      },
      {
        accessorKey: 'skonto_deadline',
        meta: {
          mobile: 'additional',
          label: t('payables.columns.skontoDeadline'),
          csv: {
            parts: [
              { id: 'deadline', header: t('payables.columns.skontoDeadline') },
              { id: 'rate', header: t('payables.columns.skontoRate') },
              { id: 'amount', header: t('payables.columns.skontoAmount') },
            ],
          },
        },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.skontoDeadline')} />,
        cell: ({ row }) => (
          <>
            <PayablesSkontoCell bill={row.original} />
            <SkontoCsvValues bill={row.original} />
          </>
        ),
      },
    ]
    if (showReason) columns.splice(3, 0, reasonColumn)
    return columns
  }, [t, showReason])
}
