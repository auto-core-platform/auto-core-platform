import { useState, type ReactNode } from 'react'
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

/** AUT-3638: lets the vehicle record name another customer and hold the amount back. */
type DescribeOwner = (doc: LegacyDocumentSummary, amount: string) => { note: ReactNode; total: ReactNode }

function LegacyDocumentRow({ doc, onOpen, describeOwner }: { doc: LegacyDocumentSummary; onOpen: (id: string) => void; describeOwner?: DescribeOwner }) {
  const { t } = useTranslation()
  const amount = formatCurrency(signedGross(doc))
  const owner = describeOwner?.(doc, amount)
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
          {owner?.note}
        </div>
        <div className='flex shrink-0 flex-col items-end gap-1'>
          {doc.origin === 'PRIOR_SYSTEM' ? <Badge variant='outline'>{t('legacyHistory.priorSystem')}</Badge> : null}
          <span className='text-sm tabular-nums'>{owner ? owner.total : amount}</span>
        </div>
      </button>
    </li>
  )
}

type LegacyHistoryOptions = { openItemsHint?: boolean; describeOwner?: DescribeOwner }

export function LegacyHistoryTab({ scope, openItemsHint = false, describeOwner }: { scope: LegacyDocumentScope } & LegacyHistoryOptions) {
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
                <LegacyDocumentRow key={doc.id} doc={doc} onOpen={setOpenId} describeOwner={describeOwner} />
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
export function LegacyHistoryTabContent({ openItemsHint, describeOwner, ...scope }: LegacyDocumentScope & LegacyHistoryOptions) {
  return (
    <TabsContent value='history' className='mt-4'>
      <LegacyHistoryTab scope={scope} openItemsHint={openItemsHint} describeOwner={describeOwner} />
    </TabsContent>
  )
}
