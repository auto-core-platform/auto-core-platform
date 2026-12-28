import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonVariants } from '@/components/ui/button'
import { cn, formatCurrency } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { useVendorInvoices, useVendorPayables, type VendorInvoicePage } from '@/api/vendor-payables'
import { getErrorMessage } from '@/lib/error-utils'
import { VendorInvoiceFilterBar } from './vendor-invoices-filters'
import { VendorInvoicesTable } from './vendor-invoices-table'
import { useVendorInvoiceUrlState } from './vendor-url-state'

const PAGE_SIZE = 10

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

function emptyKey(state: ReturnType<typeof useVendorInvoiceUrlState>) {
  if (state.search || state.from || state.to) return 'vendors.detail.invoices.noMatch'
  return state.openOnly ? 'vendors.detail.invoices.noOpen' : 'vendors.detail.noPurchaseInvoices'
}

function Pager({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (page: number) => void }) {
  const { t } = useTranslation('finance')
  const className = cn(buttonVariants({ variant: 'outline' }), 'min-h-11')
  return (
    <div className='flex items-center justify-between gap-2 p-3'>
      <button type='button' className={className} disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('vendors.detail.invoices.prev')}
      </button>
      <span className='text-sm text-muted-foreground'>{t('vendors.detail.invoices.page', { page, pages: pageCount })}</span>
      <button type='button' className={className} disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        {t('vendors.detail.invoices.next')}
      </button>
    </div>
  )
}

/** An address that points past the last page (bills deleted, old bookmark) falls back to the last one. */
function useClampedPage(page: number, loaded: VendorInvoicePage | undefined, setPage: (page: number) => void) {
  const last = loaded ? Math.max(1, loaded.meta.pageCount) : undefined
  useEffect(() => {
    if (last !== undefined && page > last) setPage(last)
  }, [page, last, setPage])
}

export function VendorInvoicesTab({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('finance')
  const state = useVendorInvoiceUrlState()
  const { page, search, from, to, openOnly, setPage } = state
  const { data, error, isPlaceholderData } = useVendorInvoices(vendorId, { page, pageSize: PAGE_SIZE, openOnly, search, from, to })
  useClampedPage(page, isPlaceholderData ? undefined : data, setPage)
  const rows = data?.data ?? []
  const pageCount = data?.meta.pageCount ?? 1

  return (
    <Card>
      <CardContent className='p-0'>
        <VendorInvoiceFilterBar vendorId={vendorId} state={state} />
        {error && <p role='alert' className='px-3 pb-3 text-sm text-destructive'>{getErrorMessage(error)}</p>}
        {data && (
          <p className='px-3 pb-2 text-sm font-medium' data-testid='vendor-invoices-sum'>
            {t('vendors.detail.invoices.sum', { amount: formatCurrency(Number(data.total_amount_sum)) })}
          </p>
        )}
        <VendorInvoicesTable rows={rows} emptyText={data && rows.length === 0 ? t(emptyKey(state)) : undefined} />
        {pageCount > 1 && <Pager page={page} pageCount={pageCount} onPage={setPage} />}
      </CardContent>
    </Card>
  )
}
