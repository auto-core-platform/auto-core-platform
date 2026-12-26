import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useGrossProfit, type GrossProfitDocument, type GrossProfitFilter, type GrossProfitRowKey } from '@/api/gross-profit'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { Button } from '@/components/ui/button'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'

const PAGE = 100

// A reversal has the id of its credit note and opens that page.
function documentPath({ kind, id }: GrossProfitDocument): string {
  const pattern = kind === 'invoice' ? APP_ROUTE_PATHS.salesInvoiceDetail : APP_ROUTE_PATHS.creditNoteDetail
  return pattern.replace(':id', id)
}

function DocumentItem({ row }: { row: GrossProfitDocument }) {
  const { t } = useTranslation('finance')
  return (
    <li className='px-3 py-1'>
      <div className='flex flex-wrap items-center gap-x-3'>
        <span className='tabular-nums'>{formatIsoDateOnly(row.date)}</span>
        <Link to={documentPath(row)} className='inline-flex min-h-11 items-center font-medium underline underline-offset-4'>
          {row.number}
        </Link>
        {row.kind === 'invoice' ? null : <span className='text-muted-foreground'>{t(`revenue.kind.${row.kind}`)}</span>}
        <span className='min-w-0 break-words'>{row.customer_name}</span>
      </div>
      <p className='tabular-nums text-muted-foreground'>
        {t('grossProfit.documentFigures', {
          revenue: formatCurrency(row.revenue),
          cost: row.cost === null ? t('grossProfit.costUnknown') : formatCurrency(row.cost),
          profit: formatCurrency(row.gross_profit),
        })}
      </p>
    </li>
  )
}

/** The documents of the shown period behind one row. */
export function GrossProfitDocuments({ filter, row }: { filter: GrossProfitFilter; row: GrossProfitRowKey }) {
  const { t } = useTranslation('finance')
  const [visible, setVisible] = useState(PAGE)
  const query = useGrossProfit(filter, row)
  if (query.isError) {
    return (
      <DashboardCardError
        message={getErrorMessage(query.error, t('grossProfit.loadFailed'))}
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!query.data) return <TableSkeleton cols={3} />
  const documents = query.data.documents ?? []
  if (documents.length === 0) {
    return <p className='px-3 py-2 text-sm text-muted-foreground'>{t('grossProfit.noDocuments')}</p>
  }
  return (
    <>
      <ul
        aria-label={t('grossProfit.documents', { row: t(`grossProfit.rows.${row}`) })}
        className='divide-y border-t text-sm'
      >
        {documents.slice(0, visible).map((document) => (
          <DocumentItem key={`${document.kind}:${document.id}`} row={document} />
        ))}
      </ul>
      {documents.length > visible ? (
        <Button
          type='button'
          variant='outline'
          className='m-2 min-h-11'
          data-action-exempt='ui-state'
          onClick={() => setVisible((count) => count + PAGE)}
        >
          {t('grossProfit.showMore')}
        </Button>
      ) : null}
    </>
  )
}
