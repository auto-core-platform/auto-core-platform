import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { RevenueDocumentRow, RevenueStatement } from '@/api/revenue-statement'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoDateOnly } from '@/lib/format'
import { RevenueAmountList } from './revenue-amount-list'

const DOCUMENT_PAGE = 100

// A reversal (AUT-2954) has the id of its credit note and opens that page.
function documentPath({ kind, id }: RevenueDocumentRow): string {
  const pattern = kind === 'invoice' ? APP_ROUTE_PATHS.salesInvoiceDetail : APP_ROUTE_PATHS.creditNoteDetail
  return pattern.replace(':id', id)
}

function DocumentLabel({ row }: { row: RevenueDocumentRow }) {
  const { t } = useTranslation('finance')
  return (
    <div className='flex flex-wrap items-center gap-x-3'>
      <span className='tabular-nums'>{formatIsoDateOnly(row.date)}</span>
      <Link to={documentPath(row)} className='inline-flex min-h-11 items-center font-medium underline underline-offset-4'>
        {row.number}
      </Link>
      {row.kind === 'invoice' ? null : <span className='text-muted-foreground'>{t(`revenue.kind.${row.kind}`)}</span>}
      <span className='min-w-0 break-words'>{row.customer_name}</span>
    </div>
  )
}

function RevenueDocuments({ statement }: { statement: RevenueStatement }) {
  const { t } = useTranslation('finance')
  const [visible, setVisible] = useState(DOCUMENT_PAGE)
  const { documents, totals } = statement
  if (documents.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('revenue.empty')}</p>
  }
  return (
    <>
      <RevenueAmountList
        label={t('revenue.documents')}
        rows={[
          ...documents.slice(0, visible).map((row) => ({ ...row, key: `${row.kind}:${row.id}`, label: <DocumentLabel row={row} /> })),
          { ...totals, key: 'sum', label: t('revenue.sum', { count: documents.length }), strong: true },
        ]}
      />
      {documents.length > visible ? (
        <Button
          type='button'
          variant='outline'
          className='min-h-11'
          data-action-exempt='ui-state'
          onClick={() => setVisible((count) => count + DOCUMENT_PAGE)}
        >
          {t('revenue.showMore')}
        </Button>
      ) : null}
    </>
  )
}

/** Totals, the split by area and revenue group, and the documents behind them. */
export function RevenueSections({ statement }: { statement: RevenueStatement }) {
  const { t } = useTranslation('finance')
  return (
    <div className='space-y-6'>
      <section className='space-y-2'>
        <div className='flex items-center gap-1'>
          <h2 className='text-base font-semibold'>{t('revenue.totals')}</h2>
          <InfoHint label={t('revenue.totalsHintLabel')}>{t('revenue.totalsHint')}</InfoHint>
        </div>
        <RevenueAmountList
          label={t('revenue.totals')}
          rows={[
            { ...statement.invoiced, key: 'invoiced', label: t('revenue.invoiced') },
            { ...statement.credited, key: 'credited', label: t('revenue.credited') },
            { ...statement.totals, key: 'totals', label: t('revenue.revenue'), strong: true },
          ]}
        />
      </section>
      <section className='space-y-2'>
        <h2 className='text-base font-semibold'>{t('revenue.bySource')}</h2>
        <RevenueAmountList
          label={t('revenue.bySource')}
          rows={statement.by_source.map((row) => ({ ...row, key: row.source, label: t(`revenue.source.${row.source}`) }))}
        />
      </section>
      {statement.by_revenue_group.length > 0 ? (
        <section className='space-y-2'>
          <h2 className='text-base font-semibold'>{t('revenue.byGroup')}</h2>
          <RevenueAmountList
            label={t('revenue.byGroup')}
            rows={statement.by_revenue_group.map((row) => ({
              ...row,
              key: String(row.revenue_group_id),
              label: row.revenue_group_id === null ? t('revenue.noGroup') : row.name,
            }))}
          />
        </section>
      ) : null}
      <section className='space-y-2'>
        <h2 className='text-base font-semibold'>{t('revenue.documents')}</h2>
        {/* A new period or site starts at the first page again. */}
        <RevenueDocuments key={`${statement.site_id}:${statement.period.from}:${statement.period.to}`} statement={statement} />
      </section>
    </div>
  )
}
