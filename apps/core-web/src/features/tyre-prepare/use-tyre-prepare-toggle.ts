import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import {
  tickPreparation,
  tyrePrepareKeys,
  untickPreparation,
  type TyrePrepareItem,
  type TyrePrepareList,
} from '@/api/tyre-prepare'
import { tyreStorageKeys } from '@/api/tyre-storage'
import { getErrorStatus } from '@/lib/error-utils'
import { prepareRowKey } from './tyre-prepare-model'

type Target = Pick<TyrePrepareItem, 'tyreSetId' | 'workshopOrderId'>
type Mark = Pick<TyrePrepareItem, 'prepared' | 'preparedAt'>

/**
 * Tick and untick of a prepared set (ADR-0036): optimistic, no dialog, undo in the toast.
 * An error rolls the row back; a 409 means somebody else changed it, so the list is read again.
 */
export function useTyrePrepareToggle(date: string | undefined) {
  const { t } = useTranslation('inventory')
  const queryClient = useQueryClient()
  const siteId = useAuthSession().data?.activeSiteId ?? null
  const queryKey = tyrePrepareKeys.list(siteId, date)

  function patchRow(target: Target, mark: Mark) {
    queryClient.setQueryData<TyrePrepareList>(queryKey, (list) =>
      list
        ? {
            ...list,
            items: list.items.map((item) => (prepareRowKey(item) === prepareRowKey(target) ? { ...item, ...mark } : item)),
          }
        : list,
    )
  }

  /** Set page, search and list show "Bereitgestellt" (AUT-4198). */
  function refreshSets() {
    void queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all })
  }

  function fail(error: unknown, rollback: Mark, target: Target) {
    if (getErrorStatus(error) === 409) {
      void queryClient.invalidateQueries({ queryKey: tyrePrepareKeys.all })
      toast.error(t('tyreStorage.prepare.conflict'))
      return
    }
    patchRow(target, rollback)
    toast.error(t('tyreStorage.prepare.failed'))
  }

  async function untick(target: Target, preparedAt: string, withUndo: boolean) {
    patchRow(target, { prepared: false, preparedAt: null })
    if (withUndo) {
      toast(t('tyreStorage.prepare.unticked'), {
        action: { label: t('tyreStorage.prepare.undo'), onClick: () => void tick(target, false) },
      })
    }
    try {
      await untickPreparation(target, preparedAt)
      refreshSets()
    } catch (error) {
      fail(error, { prepared: true, preparedAt }, target)
    }
  }

  async function tick(target: Target, withUndo: boolean) {
    patchRow(target, { prepared: true, preparedAt: null })
    const pending = tickPreparation(target)
    if (withUndo) {
      toast(t('tyreStorage.prepare.ticked'), {
        action: {
          label: t('tyreStorage.prepare.undo'),
          // The undo needs the server's preparedAt, so it waits for the tick that is still running.
          onClick: () => {
            void pending.then((result) => (result.preparedAt ? untick(target, result.preparedAt, false) : undefined)).catch(() => undefined)
          },
        },
      })
    }
    try {
      const result = await pending
      patchRow(target, { prepared: true, preparedAt: result.preparedAt ?? null })
      refreshSets()
    } catch (error) {
      fail(error, { prepared: false, preparedAt: null }, target)
    }
  }

  /** Flips the row; the toast offers the way back. */
  function toggle(item: TyrePrepareItem): Promise<void> {
    if (!item.prepared) return tick(item, true)
    return item.preparedAt ? untick(item, item.preparedAt, true) : Promise.resolve()
  }

  return { toggle }
}
