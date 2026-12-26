import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { LegacyHistoryLoadMore } from '@/components/legacy-history/LegacyHistoryLoadMore'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { useLegacyDocuments, type LegacyDocumentScope, type LegacyDocumentSummary } from '@/api/legacy-documents'
import { formatCurrency } from '@/lib/format/display'
import { formatDate } from '@/lib/format'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { LegacyDocumentDialog } from './LegacyDocumentDialog'
import { signedGross } from './legacy-history-model'

function LegacyDocumentRow({ doc, onOpen }: { doc: LegacyDocumentSummary; onOpen: (id: string) => void }) {
  const { t } = useTranslation()
  return (
    <li>
      <button
        type='button'
        onClick={() => onOpen(doc.id)}
        aria-label={t('legacyHistory.openAria', { number: doc.doc_no })}
        className='flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'
      >
        <div className='min-w-0 flex-1'>
          <div className='break-words font-medium'>{doc.doc_no}</div>
          <div className='text-sm text-muted-foreground'>
            {translateEnum('legacyDocumentType', doc.doc_type)} · {formatDate(doc.doc_date)}
          </div>
        </div>
        <div className='flex shrink-0 flex-col items-end gap-1'>
          {doc.origin === 'PRIOR_SYSTEM' ? <Badge variant='outline'>{t('legacyHistory.priorSystem')}</Badge> : null}
          <span className='text-sm tabular-nums'>{formatCurrency(signedGross(doc))}</span>
        </div>
      </button>
    </li>
  )
}

export function LegacyHistoryTab({ scope, openItemsHint = false }: { scope: LegacyDocumentScope; openItemsHint?: boolean }) {
  const { t } = useTranslation()
  const [openId, setOpenId] = useState<string | null>(null)
  const query = useLegacyDocuments(scope)
  const docs = query.data?.pages.flatMap((page) => page.data) ?? []

  return (
    <div className='space-y-3'>
      <Card>
        <CardContent className='p-0'>
          {query.isPending ? (
            <Skeleton className='m-3 h-14' />
          ) : query.isError ? (
            <p role='alert' className='py-6 text-center text-sm text-destructive'>
              {t('legacyHistory.loadError')}
            </p>
          ) : docs.length === 0 ? (
            <p className='py-6 text-center text-sm text-muted-foreground'>{openItemsHint ? t('legacyHistory.emptyCustomer') : t('legacyHistory.empty')}</p>
          ) : (
            <ul className='divide-y divide-border'>
              {docs.map((doc) => (
                <LegacyDocumentRow key={doc.id} doc={doc} onOpen={setOpenId} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {query.hasNextPage ? (
        <LegacyHistoryLoadMore loading={query.isFetchingNextPage} onLoadMore={() => void query.fetchNextPage()} />
      ) : null}
      <LegacyDocumentDialog id={openId} scope={scope} onClose={() => setOpenId(null)} onOpen={setOpenId} />
    </div>
  )
}

/** The "history" tab panel of a vehicle or customer detail page. */
export function LegacyHistoryTabContent({ openItemsHint, ...scope }: LegacyDocumentScope & { openItemsHint?: boolean }) {
  return (
    <TabsContent value='history' className='mt-4'>
      <LegacyHistoryTab scope={scope} openItemsHint={openItemsHint} />
    </TabsContent>
  )
}
