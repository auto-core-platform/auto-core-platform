import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { PurchaseInvoice } from '@/api/types'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { PurchaseBillDueBadge } from '@/pages/purchase-bills/PurchaseBillDueBadge'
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
  if (!bill.vendor) return <span>{t('placeholders.missing')}</span>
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

/** Columns of the payables list; amounts are the server's open amount, never summed here (AUT-2587). */
export function usePayablesColumns(): ColumnDef<PurchaseInvoice>[] {
  const { t } = useTranslation('finance')
  return useMemo(
    () => [
      {
        id: 'vendor',
        meta: { mobile: 'title' },
        enableSorting: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.vendor')} />,
        cell: ({ row }) => <VendorCell bill={row.original} />,
      },
      {
        accessorKey: 'vendor_invoice_number',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.billNumber')} />,
        cell: ({ row }) => <span className='font-medium'>{row.original.vendor_invoice_number}</span>,
      },
      {
        accessorKey: 'due_date',
        meta: { mobile: 'details' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.dueDate')} />,
        cell: ({ row }) => (
          <div className='flex flex-col items-start gap-1'>
            <DateCell value={row.original.due_date} />
            <PurchaseBillDueBadge bill={row.original} />
          </div>
        ),
      },
      {
        accessorKey: 'open_amount',
        meta: { mobile: 'trailing' },
        enableSorting: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('payables.columns.openAmount')} />,
        cell: ({ row }) => (
          <div className='text-right font-medium' data-testid='payable-open-amount'>
            {formatCurrency(row.original.open_amount)}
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
        cell: ({ row }) => <PayablesSkontoCell bill={row.original} />,
      },
    ],
    [t],
  )
}
