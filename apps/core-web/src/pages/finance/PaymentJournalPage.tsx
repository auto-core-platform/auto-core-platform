import { useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { usePaymentJournalSummary } from '@/api/payment-journal'
import { PaymentJournalExportButton } from '@/components/finance/payment-journal-export'
import { PaymentJournalFilterBar } from '@/components/finance/payment-journal-filter-bar'
import { PaymentJournalTable } from '@/components/finance/payment-journal-table'
import { PaymentJournalTotals } from '@/components/finance/payment-journal-totals'
import { PageHeader } from '@/components/layout/PageHeader'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
  parsePaymentJournalFilter,
  withPaymentJournalFilter,
  type PaymentJournalFilter,
} from '@/lib/payment-journal-filter'

export default function PaymentJournalPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const access = useAccess()
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.toString()
  const filter = useMemo(() => parsePaymentJournalFilter(new URLSearchParams(query)), [query])
  const summary = usePaymentJournalSummary(filter)
  const setFilter = (next: PaymentJournalFilter) =>
    setSearchParams((previous) => withPaymentJournalFilter(previous, next))

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader
        className='mb-0'
        title={t('paymentJournal.title')}
        badge={
          <InfoHint label={t('paymentJournal.pageHintLabel')} data-testid='payment-journal-hint'>
            {t('paymentJournal.pageHint')}
          </InfoHint>
        }
        actions={
          <PaymentJournalExportButton filter={filter} hasItems={(summary.data?.entryCount ?? 0) > 0} access={access} />
        }
      />
      <PaymentJournalFilterBar filter={filter} shown={summary.data} sites={summary.data?.sites ?? []} onChange={setFilter} />
      {summary.isError ? (
        <p role='alert' className='text-sm text-destructive'>
          {getErrorMessage(summary.error, t('paymentJournal.summaryFailed'))}
        </p>
      ) : (
        <PaymentJournalTotals summary={summary.data} />
      )}
      <PaymentJournalTable filter={filter} totalCount={summary.data?.entryCount} />
    </div>
  )
}
