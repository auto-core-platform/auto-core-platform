import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { LEGACY_OPEN_ITEMS_ROOT } from '@/features/realtime/realtime-query-roots'
import type { EntityUpdatedPayload } from '@/features/realtime/types'
import { formatDateShort } from '@/lib/format'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

const SHOWN = { queryKey: LEGACY_OPEN_ITEMS_ROOT, type: 'active' } as const

/**
 * Tells the user that the open items on screen (list or customer badge) now show a newly published snapshot
 * (AUT-2985). Silent when none are on screen or their reload failed.
 */
export async function announceLegacyOpenItemSnapshot(queryClient: QueryClient, payload: EntityUpdatedPayload) {
  const { type, asOf } = payload
  if (type !== 'LEGACY_OPEN_ITEM_SNAPSHOT' || !asOf) return
  const cache = queryClient.getQueryCache()
  if (cache.findAll(SHOWN).length === 0) return
  // Joins the reload the event already started instead of starting a second one.
  await queryClient.refetchQueries(SHOWN, { cancelRefetch: false })
  if (cache.findAll(SHOWN).some((query) => query.state.status === 'error')) return
  await ensureNamespaceLoaded('finance')
  toast.info(i18n.t('finance:legacyOpenItems.snapshotLoaded', { date: formatDateShort(asOf) }), {
    id: 'legacy-open-items-snapshot',
  })
}
