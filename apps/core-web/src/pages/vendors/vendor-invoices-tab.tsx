import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useVendorInvoices, useVendorPayables, type VendorInvoiceRow } from '@/api/vendor-payables'
import { parseLocalDate } from '@/lib/date-utils'
import { formatDate } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { DataTableRowDetailLink } from '@/components/data-table/data-table-row-link'

const PAGE_SIZE = 10

function dayLabel(value: string, missing: string) {
  const date = parseLocalDate(value)
  return date ? formatDate(date) : missing
}

/** A negative balance means the supplier owes us: shown as a credit balance. */
function NetAmount({ net }: { net: number }) {
  const { t } = useTranslation(['finance'])
  return net < 0 ? t('vendorCredit.balance', { amount: formatCurrency(-net) }) : formatCurrency(net)
}

/** Balance header of the supplier detail: open amount over all bills, of which overdue. */
export function VendorPayablesSummary({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation(['finance'])
  const { data, error } = useVendorPayables(vendorId)
  if (error) return <p role='alert' className='text-sm text-destructive'>{getErrorMessage(error)}</p>
  if (!data) return null
  const credit = Number(data.credit_amount)
  const net = Number(data.open_amount)
  const hasOpen = data.open_count > 0 || credit > 0
  return (
    <section aria-label={t('vendors.detail.payables.title')} data-testid='vendor-payables' className='rounded-lg border p-4'>
      <h2 className='text-sm font-medium text-muted-foreground'>{t('vendors.detail.payables.title')}</h2>
      <p className='mt-1 text-2xl font-semibold' data-testid='vendor-payables-open'>
        {hasOpen ? <NetAmount net={net} /> : t('vendors.detail.payables.none')}
      </p>
      {credit > 0 && (
        <p className='text-sm text-muted-foreground' data-testid='vendor-payables-credit'>
          {t('vendorCredit.included', { amount: formatCurrency(credit) })}
        </p>
      )}
      {hasOpen && data.overdue_count > 0 && (
        <p className='text-sm font-medium text-destructive' data-testid='vendor-payables-overdue'>
          {t('vendors.detail.payables.overdueOf', {
            amount: formatCurrency(Number(data.overdue_amount)),
            count: data.overdue_count,
          })}
        </p>
      )}
    </section>
  )
}

// Stretched link: the ::after layer covers the whole (relative) row, so the full row is clickable (AUT-1840).
const LINK_CLASS = 'min-h-11 min-w-11 after:absolute after:inset-0 after:content-[""]'

function InvoiceRow({ invoice, missing, draftLabel }: { invoice: VendorInvoiceRow; missing: string; draftLabel: string }) {
  const { t } = useTranslation(['finance'])
  const number = invoice.invoice_number || invoice.vendor_invoice_number || draftLabel
  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='font-medium'>
        <DataTableRowDetailLink
          href={`/purchase-bills/${invoice.id}`}
          accessibleName={t('vendors.detail.openInvoiceAria', { number })}
          className={LINK_CLASS}
        >
          {number}
        </DataTableRowDetailLink>
      </TableCell>
      <TableCell>{dayLabel(invoice.invoice_date, missing)}</TableCell>
      <TableCell>{dayLabel(invoice.due_date, missing)}</TableCell>
      <TableCell><StatusBadge status={invoice.is_overdue ? 'OVERDUE' : invoice.status} /></TableCell>
      <TableCell className='text-right'>{formatCurrency(Number(invoice.total_amount))}</TableCell>
      <TableCell className='text-right'>{formatCurrency(Number(invoice.open_amount))}</TableCell>
    </TableRow>
  )
}

export function VendorInvoicesTab({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation(['finance', 'common'])
  const [page, setPage] = useState(1)
  const [openOnly, setOpenOnly] = useState(false)
  const { data, error } = useVendorInvoices(vendorId, { page, pageSize: PAGE_SIZE, openOnly })
  const rows = data?.data ?? []
  const pageCount = data?.meta.pageCount ?? 1
  const missing = t('placeholders.missing', { ns: 'common' })

  return (
    <Card>
      <CardContent className='p-0'>
        <div className='flex items-center justify-between gap-2 p-3'>
          <button
            type='button'
            className={cn(buttonVariants({ variant: openOnly ? 'default' : 'outline' }), 'min-h-11')}
            aria-pressed={openOnly}
            onClick={() => {
              setOpenOnly((value) => !value)
              setPage(1)
            }}
          >
            {t('vendors.detail.invoices.openOnly')}
          </button>
        </div>
        {error && <p role='alert' className='px-3 pb-3 text-sm text-destructive'>{getErrorMessage(error)}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.invoiceNumber')}</TableHead>
              <TableHead>{t('columns.date')}</TableHead>
              <TableHead>{t('columns.dueDate')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead className='text-right'>{t('columns.total')}</TableHead>
              <TableHead className='text-right'>{t('columns.openAmount')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((invoice) => (
              <InvoiceRow key={invoice.id} invoice={invoice} missing={missing} draftLabel={t('vendors.detail.draftShort')} />
            ))}
            {data && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className='py-4 text-center text-muted-foreground'>
                  {openOnly ? t('vendors.detail.invoices.noOpen') : t('vendors.detail.noPurchaseInvoices')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {pageCount > 1 && (
          <div className='flex items-center justify-between gap-2 p-3'>
            <button type='button' className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11')} disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {t('vendors.detail.invoices.prev')}
            </button>
            <span className='text-sm text-muted-foreground'>{t('vendors.detail.invoices.page', { page, pages: pageCount })}</span>
            <button type='button' className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11')} disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
              {t('vendors.detail.invoices.next')}
            </button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
