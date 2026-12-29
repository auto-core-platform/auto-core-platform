import { useCallback, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button, buttonVariants } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { useDebouncedSearchDraft } from '@/hooks/useDebouncedSearchDraft'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { cn } from '@/lib/utils'
import type { useVendorInvoiceUrlState } from './vendor-url-state'

type State = ReturnType<typeof useVendorInvoiceUrlState>

function DayFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <div className='min-w-0 space-y-1'>
      <label htmlFor={id} className='text-sm text-muted-foreground'>{label}</label>
      <DateField id={id} aria-label={label} value={value} onChange={onChange} className='min-h-11' />
    </div>
  )
}

/** Number search, period and open-only switch of the supplier's bill tab, plus the way into the bill list. */
export function VendorInvoiceFilterBar({ vendorId, state }: { vendorId: string; state: State }) {
  const { t } = useTranslation('finance')
  const { setFilter, openOnly } = state
  const commitSearch = useCallback((search: string) => setFilter({ search }), [setFilter])
  const [draft, setDraft] = useDebouncedSearchDraft(state.search, commitSearch)

  return (
    <div className='space-y-3 p-3'>
      <Input
        type='search'
        className='min-h-11'
        aria-label={t('vendors.detail.invoices.search')}
        placeholder={t('vendors.detail.invoices.search')}
        value={draft}
        maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
        <DayFilter label={t('vendors.detail.invoices.from')} value={state.from} onChange={(from) => setFilter({ from })} />
        <DayFilter label={t('vendors.detail.invoices.to')} value={state.to} onChange={(to) => setFilter({ to })} />
      </div>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <button
          type='button'
          className={cn(buttonVariants({ variant: openOnly ? 'default' : 'outline' }), 'min-h-11')}
          aria-pressed={openOnly}
          onClick={() => setFilter({ openOnly: !openOnly })}
        >
          {t('vendors.detail.invoices.openOnly')}
        </button>
        <Button variant='link' className='h-auto min-h-11 whitespace-normal px-0 text-left' asChild>
          <Link to={`${APP_ROUTE_PATHS.purchaseBills}?${new URLSearchParams({ filter_vendorId: vendorId })}`}>
            {t('vendors.detail.invoices.openAll')}
          </Link>
        </Button>
      </div>
    </div>
  )
}
