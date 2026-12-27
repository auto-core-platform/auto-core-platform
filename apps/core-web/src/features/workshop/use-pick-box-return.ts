import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useConfirmPickBoxReturned } from '@/api/workshop'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createWorkshopPickBoxReturnedAction } from '@/features/actions/workshop-pick-box-actions'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * "Zurückgelegt" for the boxes of cancelled and stopped orders in the pick queue, as row buttons and Cmd+K entries (AUT-4079).
 */
export function usePickBoxReturn(entries: ReadonlyArray<{ orderId: string; orderNo: string }>) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { mutateAsync, isPending } = useConfirmPickBoxReturned()

  const boxReturned = useCallback(
    async (orderId: string) => {
      try {
        await mutateAsync(orderId)
        toast.success(t('pick.queue.stage.returned'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('pick.queue.stage.returnFailed')))
      }
    },
    [mutateAsync, t],
  )

  const action = useMemo(
    () =>
      createWorkshopPickBoxReturnedAction({
        label: t('pick.queue.stage.confirmReturn'),
        entries: entries.map((entry) => ({
          orderId: entry.orderId,
          label: t('pick.queue.stage.confirmReturnFor', { orderNo: entry.orderNo }),
        })),
      }),
    [entries, t],
  )

  useEffect(() => {
    const items = mapRegistryActionsToPalette(
      [action],
      access,
      {},
      { open: () => {}, boxReturned: (orderId: string) => void boxReturned(orderId) },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('pick.queue.title'), items } : null, 'pick-box-return')
    return () => publishSelectionPaletteSection(null, 'pick-box-return')
  }, [access, action, boxReturned, t])

  return { action, boxReturned, isPending }
}
