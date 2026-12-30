import { cardRequestInit, type CardRequestOptions } from '@/api/card-request-timeout'
import { useQuery } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { canOpenTyrePrepareList } from '@/features/actions/action-role-predicates'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from './auth-session'
import { TYRE_PREPARE_QUERY_ROOT } from './tyre-prepare-query-root'
import { fetchWithAuth } from './client'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'

export type TyrePrepareList = components['schemas']['TyrePrepareListResponseDto']
export type TyrePrepareItem = components['schemas']['TyrePrepareItemDto']
export type TyreShelfReturn = components['schemas']['TyreShelfReturnDto']
type TyrePreparation = components['schemas']['TyrePreparationResponseDto']

export const tyrePrepareKeys = {
  all: TYRE_PREPARE_QUERY_ROOT,
  list: (siteId: string | null, date: string | undefined) =>
    [...tyrePrepareKeys.all, 'list', siteId, date ?? 'default'] as const,
}

/** The list, the widget and the Cmd+K entries exist only while the site setting is on and the member may read sets. */
export function useTyrePrepareEnabled(): boolean {
  const session = useAuthSession().data
  const access = useAccess()
  return session?.tyrePrepareListEnabled === true && canOpenTyrePrepareList(access)
}

/** `date` undefined: the server picks the target date from the lead time. */
export function useTyrePrepareList(date: string | undefined, enabled = true, options: CardRequestOptions = {}) {
  const siteId = useAuthSession().data?.activeSiteId ?? null
  return useQuery<TyrePrepareList>({
    queryKey: tyrePrepareKeys.list(siteId, date),
    enabled,
    queryFn: async ({ signal }) => {
      const query = date ? `?date=${encodeURIComponent(date)}` : ''
      const response = await fetchWithAuth(`/api/tyre-sets/prepare${query}`, cardRequestInit(signal, options))
      if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.prepare.loadFailed'))
      return response.json()
    },
  })
}

export async function tickPreparation(item: Pick<TyrePrepareItem, 'tyreSetId' | 'workshopOrderId'>) {
  const response = await fetchWithAuth(`/api/tyre-sets/${item.tyreSetId}/preparations`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workshopOrderId: item.workshopOrderId }),
  })
  if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.prepare.failed'))
  return (await response.json()) as TyrePreparation
}

export async function untickPreparation(
  item: Pick<TyrePrepareItem, 'tyreSetId' | 'workshopOrderId'>,
  expectedPreparedAt: string,
  /** AUT-4198: the wheels are back on the shelf, which is recorded on the set. */
  returned = false,
) {
  const query = new URLSearchParams({ workshopOrderId: item.workshopOrderId, expectedPreparedAt })
  if (returned) query.set('returned', 'true')
  const response = await fetchWithAuth(`/api/tyre-sets/${item.tyreSetId}/preparations?${query}`, {
    method: 'DELETE',
  })
  if (!response.ok) await throwHttpError(response, i18n.t('inventory:tyreStorage.prepare.failed'))
  return (await response.json()) as TyrePreparation
}
