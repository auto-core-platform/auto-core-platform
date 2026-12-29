import type { TFunction } from 'i18next'
import type { PickListWhen, useWorkshopPickList } from '@/api/workshop'

type PickListQuery = Pick<ReturnType<typeof useWorkshopPickList>, 'data' | 'isError' | 'refetch'>

/**
 * DataTable props that keep a failed load apart from an empty queue (AUT-4103). "All staged" needs an
 * unfiltered answer with no orders at all: not one empty day, an empty page past the end or a failed reload.
 */
export function pickQueueLoadState(t: TFunction<'workshop'>, query: PickListQuery, when: PickListWhen) {
  const isQueueClear = !query.isError && when === 'all' && query.data?.meta?.total === 0
  return {
    isError: query.isError,
    hasUsableData: query.data !== undefined,
    fetchErrorMessage: query.isError ? t('pick.queue.loadFailed') : undefined,
    onRetry: () => void query.refetch(),
    emptyState: isQueueClear ? { message: t('pick.queue.allStaged') } : undefined,
  }
}
