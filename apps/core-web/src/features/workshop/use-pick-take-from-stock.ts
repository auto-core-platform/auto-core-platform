import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReleaseOrderedPickLine, type WorkshopPickAvailabilityLine } from '@/api/workshop'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createWorkshopPartLineTakeFromStockAction } from '@/features/actions/workshop-part-request-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { canTakeFromStock } from './pick-availability'

type PickLineRef = { workshopTaskLineItemId: string; itemNo: string }

/**
 * "Aus Lager nehmen" (AUT-2762): releases the ordered quantity of a line so free stock can be picked. Also published
 * to Cmd+K while the drawer is open, one entry per line that offers it.
 */
export function usePickTakeFromStock(
  orderId: string | null,
  isOpen: boolean,
  lines: readonly PickLineRef[],
  availabilityByLineId: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { mutateAsync, isPending, variables } = useReleaseOrderedPickLine()

  const takeFromStock = useCallback(
    async (lineId: string) => {
      if (!orderId) return
      try {
        const result = await mutateAsync({ orderId, lineId })
        // Nothing released means every slice is already received or staged: the line stays bound.
        if (Number(result.released) > 0) toast.success(t('pick.drawer.takeFromStockDone'))
        else toast.error(t('pick.drawer.takeFromStockNothing'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('pick.drawer.takeFromStockFailed')))
      }
    },
    [mutateAsync, orderId, t],
  )

  const entries = useMemo(
    () =>
      lines
        .filter((line) => canTakeFromStock(availabilityByLineId.get(line.workshopTaskLineItemId)))
        .map((line) => ({ lineItemId: line.workshopTaskLineItemId, label: line.itemNo })),
    [lines, availabilityByLineId],
  )

  useEffect(() => {
    if (!isOpen) return
    const items = mapRegistryActionsToPalette(
      [createWorkshopPartLineTakeFromStockAction({ label: t('pick.drawer.takeFromStock'), entries })],
      access,
      {},
      { takeFromStock: (lineId: string) => void takeFromStock(lineId) },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('pick.drawer.paletteHeading'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, entries, isOpen, t, takeFromStock])

  return { takeFromStock, pendingLineId: isPending ? (variables?.lineId ?? null) : null }
}
