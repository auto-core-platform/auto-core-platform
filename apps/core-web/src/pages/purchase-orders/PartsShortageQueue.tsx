import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { usePartsShortages } from '@/api/parts-requisitions'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { groupShortagesByMake, shortageGroupKey } from './shortage-groups'
import { PendingRequisitionCard } from './PendingRequisitionCard'
import { pendingKey, usePendingRequisitions } from './pending-requisitions'
import { ShortageGroupCard } from './ShortageGroupCard'
import { useShortageReservePalette } from './use-shortage-reserve'

/** Open part requests of workshop orders, ordered per vehicle make and vendor (AUT-1575). */
export default function PartsShortageQueue() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const shortages = usePartsShortages()
  const vendors = useVendors({ page: 1, pageSize: 100, filters: [] })
  const pending = usePendingRequisitions()
  // Only the lines a pending requisition already covers are hidden; other shortages of the make stay orderable.
  const pendingLines = new Set(pending.entries.flatMap((entry) => entry.requisition.lines.map((line) => line.workshopTaskLineItemId)))
  const visible = (shortages.data ?? []).filter((shortage) => !pendingLines.has(shortage.workshopTaskLineItemId))
  const groups = groupShortagesByMake(visible)
  useShortageReservePalette(visible)

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('shortages.title')}
      />
      {shortages.isLoading ? (
        <div role="status" aria-busy="true" className="space-y-3">
          <span className="sr-only">{t('shared.loading')}</span>
          <Skeleton className="h-32 w-full" />
        </div>
      ) : shortages.error ? (
        <Empty>
          <EmptyDescription>{t('shortages.loadFailed')}</EmptyDescription>
        </Empty>
      ) : groups.length === 0 && pending.entries.length === 0 ? (
        <Empty>
          <EmptyDescription>{t('shortages.empty')}</EmptyDescription>
        </Empty>
      ) : (
        <>
          {pending.entries.map((entry) => (
            <PendingRequisitionCard
              key={`pending:${pendingKey(entry)}`}
              pending={entry}
              vendors={vendors.data?.data ?? []}
              vendorsLoaded={vendors.isSuccess}
              onDone={pending.clear}
            />
          ))}
          {groups.map((group) => (
              <ShortageGroupCard
                key={shortageGroupKey(group.brandId, group.make)}
                group={group}
                vendors={vendors.data?.data ?? []}
                vendorsLoaded={vendors.isSuccess}
                onPending={pending.add}
              />
            ))}
        </>
      )}
    </div>
  )
}
