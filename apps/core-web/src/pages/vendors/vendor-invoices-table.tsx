import { useTranslation } from 'react-i18next'
import { DataTableRowDetailLink } from '@/components/data-table/data-table-row-link'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { VendorInvoiceRow } from '@/api/vendor-payables'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import { cn, formatCurrency } from '@/lib/utils'

/** Below this width only number, due date and amount fit without sideways scrolling (AUT-3728). */
const COMPACT_BELOW = 640

// Stretched link: the ::after layer covers the whole (relative) row, so the full row is clickable (AUT-1840).
const LINK_CLASS = 'min-h-11 min-w-11 after:absolute after:inset-0 after:content-[""]'

function InvoiceRow({ invoice, compact }: { invoice: VendorInvoiceRow; compact: boolean }) {
  const { t } = useTranslation(['finance', 'common'])
  const number = invoice.invoice_number || invoice.vendor_invoice_number || t('vendors.detail.draftShort')
  const dayLabel = (value: string) => {
    const date = parseLocalDate(value)
    return date ? formatDate(date) : t('placeholders.missing', { ns: 'common' })
  }
  const status = <StatusBadge status={invoice.is_overdue ? 'OVERDUE' : invoice.status} />
  const total = formatCurrency(Number(invoice.total_amount))
  const open = formatCurrency(Number(invoice.open_amount))
  const link = (
    <DataTableRowDetailLink
      href={`/purchase-bills/${invoice.id}`}
      accessibleName={t('vendors.detail.openInvoiceAria', { number })}
      className={LINK_CLASS}
    >
      {number}
    </DataTableRowDetailLink>
  )

  if (compact) {
    return (
      <TableRow className='relative hover:bg-accent/50'>
        <TableCell className='whitespace-normal break-all px-2 font-medium'>
          {link}
          <div>{status}</div>
        </TableCell>
        <TableCell className='px-2'>{dayLabel(invoice.due_date)}</TableCell>
        <TableCell className='px-2 text-right'>
          {total}
          {Number(invoice.open_amount) > 0 && invoice.open_amount !== invoice.total_amount && (
            <div className='text-xs text-muted-foreground'>{t('purchaseBills.list.openAmount', { amount: open })}</div>
          )}
        </TableCell>
      </TableRow>
    )
  }
  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='font-medium'>{link}</TableCell>
      <TableCell>{dayLabel(invoice.invoice_date)}</TableCell>
      <TableCell>{dayLabel(invoice.due_date)}</TableCell>
      <TableCell>{status}</TableCell>
      <TableCell className='text-right'>{total}</TableCell>
      <TableCell className='text-right'>{open}</TableCell>
    </TableRow>
  )
}

export function VendorInvoicesTable({ rows, emptyText }: { rows: VendorInvoiceRow[]; emptyText?: string }) {
  const { t } = useTranslation('finance')
  const compact = useIsBelowWidth(COMPACT_BELOW)
  const headClass = cn(compact && 'px-2')
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className={headClass}>{t('columns.invoiceNumber')}</TableHead>
          {!compact && <TableHead>{t('columns.date')}</TableHead>}
          <TableHead className={headClass}>{t('columns.dueDate')}</TableHead>
          {!compact && <TableHead>{t('columns.status')}</TableHead>}
          <TableHead className={cn(headClass, 'text-right')}>{t('columns.total')}</TableHead>
          {!compact && <TableHead className='text-right'>{t('columns.openAmount')}</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((invoice) => (
          <InvoiceRow key={invoice.id} invoice={invoice} compact={compact} />
        ))}
        {emptyText && (
          <TableRow>
            <TableCell colSpan={compact ? 3 : 6} className='py-4 text-center text-muted-foreground'>
              {emptyText}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  )
}
