import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReserveShortage } from '@/api/parts-requisitions'
import type { PartsShortage } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { canCreatePartsReservation } from '@/features/actions/action-role-predicates'
import { createPartsShortageReserveAction } from '@/features/actions/parts-shortage-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { getErrorMessage } from '@/lib/error-utils'
import { canReserveFromStock } from './shortage-groups'

/** Reserves the whole shortage of a line from the bin the server named, with a toast for the outcome. */
export function useReserveShortageLine() {
  const { t } = useTranslation('finance')
  const { mutate, isPending } = useReserveShortage()
  const reserve = useCallback(
    (shortage: PartsShortage) => {
      if (!canReserveFromStock(shortage) || shortage.reserveLocationId == null) return
      mutate(
        {
          workshopTaskLineItemId: shortage.workshopTaskLineItemId,
          quantity: Number(shortage.shortageQuantity),
          locationId: shortage.reserveLocationId,
        },
        {
          onSuccess: () => toast.success(t('shortages.reserved')),
          onError: (error) => toast.error(getErrorMessage(error, t('shortages.reserveFailed'))),
        },
      )
    },
    [mutate, t],
  )
  return { reserve, isPending }
}

/** Cmd+K on the shortage queue: "Reservieren" for every line the free stock covers (AUT-2763). */
export function useShortageReservePalette(shortages: PartsShortage[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { reserve } = useReserveShortageLine()
  const reservable = useMemo(
    () => (canCreatePartsReservation(access) ? shortages.filter(canReserveFromStock) : []),
    [access, shortages],
  )

  useEffect(() => {
    const actions = [
      createPartsShortageReserveAction({
        label: t('shortages.reserve'),
        entries: reservable.map((shortage) => ({
          lineItemId: shortage.workshopTaskLineItemId,
          label: t('shortages.reserveLine', { item: `${shortage.itemNo} ${shortage.description}` }),
        })),
      }),
    ]
    const items = mapRegistryActionsToPalette(
      actions,
      access,
      {},
      {
        reserve: (lineItemId: string) => {
          const shortage = reservable.find((candidate) => candidate.workshopTaskLineItemId === lineItemId)
          if (shortage) reserve(shortage)
        },
      },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('shortages.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, reservable, reserve, t])
}
