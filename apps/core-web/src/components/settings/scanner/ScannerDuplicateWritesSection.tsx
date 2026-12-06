import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { REQUEST_LOG_PAGE_SIZE, useScannerDuplicateWrites } from '@/api/scanner-integrations'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

export const DUPLICATE_WRITES_SECTION_ID = 'duplicate-writes'

/** "Mögliche Doppelbuchungen": scanner writes flagged as likely repeats. Read only (ADR-0044 section 7). */
export function ScannerDuplicateWritesSection() {
  const { t } = useTranslation('settings')
  const [page, setPage] = React.useState(1)
  const sectionRef = React.useRef<HTMLElement>(null)
  const { data, error, isLoading } = useScannerDuplicateWrites(page)
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / REQUEST_LOG_PAGE_SIZE))

  React.useEffect(() => {
    if (window.location.hash === `#${DUPLICATE_WRITES_SECTION_ID}`) {
      sectionRef.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [])

  const rows = data?.data ?? []
  return (
    <section id={DUPLICATE_WRITES_SECTION_ID} ref={sectionRef} className='space-y-4' aria-label={t('scanner.duplicates.heading')}>
      <div className='flex items-center gap-2'>
        <SettingsSectionHeading title={t('scanner.duplicates.heading')} />
        <InfoHint label={t('scanner.duplicates.infoLabel')}>
          <p>{t('scanner.duplicates.info')}</p>
        </InfoHint>
      </div>
      {error ? <p role='alert' className='text-sm text-destructive'>{getErrorMessage(error, t('scanner.duplicates.loadFailed'))}</p> : null}
      {!isLoading && !error && rows.length === 0 ? <p className='text-sm text-muted-foreground'>{t('scanner.duplicates.empty')}</p> : null}
      <ul className='space-y-2'>
        {rows.map((row) => (
          <li key={row.id} className='grid gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm sm:grid-cols-[1fr_1fr_auto]'>
            <div className='min-w-0 space-y-0.5'>
              <p className='break-words font-medium'>{`${row.articleNumber} · ${row.articleName}`}</p>
              <p className='text-muted-foreground'>{`${t(`scanner.duplicates.operations.${row.operation}`, { defaultValue: row.operation })} · ${row.quantity}`}</p>
            </div>
            <div className='min-w-0 space-y-0.5 text-muted-foreground'>
              <p className='break-all'>{row.userEmail}</p>
              <p>{`${t('scanner.duplicates.booked')}: ${formatDateTime(row.committedAt)}`}</p>
              {row.earlierCommittedAt ? <p>{`${t('scanner.duplicates.earlier')}: ${formatDateTime(row.earlierCommittedAt)}`}</p> : null}
            </div>
            <Button asChild variant='outline' className='min-h-11 justify-self-start'>
              <Link to={`/inventory/${row.catalogItemId}/ledger?sku=${encodeURIComponent(row.articleNumber)}`}>{t('scanner.duplicates.ledger')}</Link>
            </Button>
          </li>
        ))}
      </ul>
      {pageCount > 1 ? (
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <span className='text-sm text-muted-foreground'>{t('scanner.requests.page', { page, count: pageCount })}</span>
          <div className='flex gap-2'>
            <Button variant='outline' className='min-h-11' disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('scanner.requests.previous')}</Button>
            <Button variant='outline' className='min-h-11' disabled={page >= pageCount} onClick={() => setPage(page + 1)}>{t('scanner.requests.next')}</Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
