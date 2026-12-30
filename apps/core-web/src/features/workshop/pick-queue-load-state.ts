import type { TFunction } from 'i18next'
import type { PickListWhen, useWorkshopPickList } from '@/api/workshop'

type PickListQuery = Pick<ReturnType<typeof useWorkshopPickList>, 'data' | 'isError' | 'isPlaceholderData' | 'refetch'>

/**
 * DataTable props that keep a failed load apart from an empty queue (AUT-4103). "All staged" needs an
 * unfiltered answer with no orders at all: not one empty day, an empty page past the end, a failed reload
 * or the previous filter's answer that stays in place while the next one loads.
 */
export function pickQueueLoadState(t: TFunction<'workshop'>, query: PickListQuery, when: PickListWhen) {
  const isCurrentAnswer = !query.isError && !query.isPlaceholderData
  const isQueueClear = isCurrentAnswer && when === 'all' && query.data?.meta?.total === 0
  return {
    isError: query.isError,
    hasUsableData: query.data !== undefined,
    fetchErrorMessage: query.isError ? t('pick.queue.loadFailed') : undefined,
    onRetry: () => void query.refetch(),
    emptyState: isQueueClear ? { message: t('pick.queue.allStaged') } : undefined,
  }
}
