import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { fetchLegacyOpenItemsCsv, type LegacyOpenItemFilter } from '@/api/useLegacyOpenItems'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LegacyOpenItemsCards, LegacyOpenItemsTable } from '@/components/finance/legacy-open-items-parts'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { triggerBlobDownload } from '@/lib/download'
import { formatCurrency } from '@/lib/utils'

export const ALL_CUSTOMERS = 'all'

export function useLegacyOpenItemFilter() {
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [customerId, setCustomerId] = useState(ALL_CUSTOMERS)
  const filter: LegacyOpenItemFilter = {
    overdue: overdueOnly,
    customerId: customerId === ALL_CUSTOMERS ? undefined : customerId,
  }
  return { filter, overdueOnly, setOverdueOnly, customerId, setCustomerId }
}

export function ExportCsvButton({ filter, disabled }: { filter: LegacyOpenItemFilter; disabled: boolean }) {
  const { t } = useTranslation('finance')
  const [isExporting, setIsExporting] = useState(false)
  const exportCsv = async () => {
    setIsExporting(true)
    try {
      triggerBlobDownload(await fetchLegacyOpenItemsCsv(filter), 'legacy-open-items.csv')
    } catch {
      toast.error(t('legacyOpenItems.exportFailed'))
    } finally {
      setIsExporting(false)
    }
  }
  return (
    <Button variant='outline' className='min-h-11' disabled={disabled || isExporting} onClick={() => void exportCsv()}>
      {isExporting ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : <Download className='mr-2 h-4 w-4' aria-hidden='true' />}
      {t('legacyOpenItems.export')}
    </Button>
  )
}

type FilterState = ReturnType<typeof useLegacyOpenItemFilter>

export function LegacyOpenItemFilters({
  state,
  customers,
}: {
  state: FilterState
  customers: LegacyOpenItemList['totals']['by_customer']
}) {
  const { t } = useTranslation('finance')
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Button
        variant={state.overdueOnly ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={state.overdueOnly}
        onClick={() => state.setOverdueOnly((value) => !value)}
      >
        {t('legacyOpenItems.overdueOnly')}
      </Button>
      <Select value={state.customerId} onValueChange={state.setCustomerId}>
        <SelectTrigger className='min-h-11 w-full sm:w-64' aria-label={t('legacyOpenItems.customerFilter')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_CUSTOMERS}>{t('legacyOpenItems.allCustomers')}</SelectItem>
          {customers.map((customer) => (
            <SelectItem key={customer.customer_id ?? ''} value={customer.customer_id ?? ''}>
              {customer.customer_name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function LegacyOpenItemsBody({
  data,
  isPending,
  isError,
}: {
  data: LegacyOpenItemList | undefined
  isPending: boolean
  isError: boolean
}) {
  const { t } = useTranslation('finance')
  if (isError) {
    return (
      <Alert variant='destructive'>
        <AlertDescription>{t('legacyOpenItems.loadFailed')}</AlertDescription>
      </Alert>
    )
  }
  if (isPending) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {t('legacyOpenItems.loading')}
      </p>
    )
  }
  const items = data?.items ?? []
  if (items.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('legacyOpenItems.empty')}</p>
  }
  return (
    <>
      <p className='text-sm font-medium' data-testid='legacy-open-items-total'>
        {t('legacyOpenItems.total', { amount: formatCurrency(data?.totals.remaining_amount, 'EUR') })}
      </p>
      <LegacyOpenItemsTable items={items} />
      <LegacyOpenItemsCards items={items} />
    </>
  )
}
