import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { usePartsShortages } from '@/api/parts-requisitions'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { AlreadyOrderedLine } from './already-ordered'
import { AlreadyOrderedNotice } from './AlreadyOrderedNotice'
import { groupShortagesByMake, shortageGroupKey } from './shortage-groups'
import { ShortageGroupCard } from './ShortageGroupCard'
import { ShortageTransferDialog } from './ShortageTransferDialog'
import { useShortageReservePalette } from './use-shortage-reserve'
import { useShortageTransferTarget } from './use-shortage-transfer'

/** Loading, load error and empty state of the queue; otherwise the order groups. */
function ShortageQueueBody({ isLoading, failed, isEmpty, children }: { isLoading: boolean; failed: boolean; isEmpty: boolean; children: ReactNode }) {
  const { t } = useTranslation('finance')
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t('shared.loading')}</span>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }
  if (failed || isEmpty) {
    return (
      <Empty>
        <EmptyDescription>{t(failed ? 'shortages.loadFailed' : 'shortages.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return children
}

/** Open part requests of workshop orders, ordered per vehicle make and vendor (AUT-1575). */
export default function PartsShortageQueue() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const shortages = usePartsShortages()
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const groups = groupShortagesByMake(shortages.data ?? [])
  const { target, startTransfer, closeTransfer } = useShortageTransferTarget()
  useShortageReservePalette(shortages.data ?? [], startTransfer)
  const [alreadyOrdered, setAlreadyOrdered] = useState<AlreadyOrderedLine[]>([])

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shortages.title')}
      />
      <AlreadyOrderedNotice lines={alreadyOrdered} />
      {/* `failed` is the first load only: a failed re-read keeps the list, and with it the vendor, costs and ticks the user entered. */}
      <ShortageQueueBody isLoading={shortages.isLoading} failed={shortages.isLoadingError} isEmpty={groups.length === 0}>
        {groups.map((group) => (
          <ShortageGroupCard
            key={shortageGroupKey(group.brandId, group.make)}
            group={group}
            vendors={vendors.data?.data ?? []}
            vendorsLoaded={vendors.isSuccess}
            onTransfer={startTransfer}
            onAlreadyOrdered={setAlreadyOrdered}
          />
        ))}
      </ShortageQueueBody>
      {target ? <ShortageTransferDialog target={target} onClose={closeTransfer} /> : null}
    </div>
  )
}
