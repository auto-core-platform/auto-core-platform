import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useReserveShortage } from '@/api/parts-requisitions'
import type { PartsShortage } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { canCreatePartsReservation, canCreateStockTransfer } from '@/features/actions/action-role-predicates'
import { createPartsShortageOrderAction, createPartsShortageReserveAction, createPartsShortageTransferAction } from '@/features/actions/parts-shortage-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { getErrorMessage } from '@/lib/error-utils'
import { canReserveFromStock } from './shortage-groups'
import { transferTargets, type StartShortageTransfer } from './use-shortage-transfer'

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

/** A card whose order can be submitted right now; `run` is the same handler as its button. */
export type ShortageOrderEntry = { label: string; run: () => void }
export type RegisterShortageOrder = (cardId: string, entry: ShortageOrderEntry | null) => void

/** The ready cards of the queue, registered by the cards themselves. */
export function useShortageOrderEntries() {
  const [orders, setOrders] = useState<Record<string, ShortageOrderEntry>>({})
  const register = useCallback<RegisterShortageOrder>((cardId, entry) => {
    setOrders((previous) => {
      const next = { ...previous }
      if (entry) next[cardId] = entry
      else delete next[cardId]
      return next
    })
  }, [])
  return { orders, register }
}

/** Offers a card's order in Cmd+K while its button is enabled (ADR-0036). */
export function useCardOrderPalette(onOrderReady: RegisterShortageOrder, cardId: string, label: string, enabled: boolean, submit: () => void) {
  const submitRef = useRef(submit)
  useEffect(() => {
    submitRef.current = submit
  })
  useEffect(() => {
    if (!enabled) return
    onOrderReady(cardId, { label, run: () => submitRef.current() })
    return () => onOrderReady(cardId, null)
  }, [cardId, enabled, label, onOrderReady])
}

/**
 * Cmd+K on the shortage queue: "Reservieren" for every line the free stock covers (AUT-2763) and
 * "Umlagern" for every line another site has stock for (AUT-3545), "Bestellen" for every ready card (AUT-2781).
 */
export function useShortageReservePalette(shortages: PartsShortage[], startTransfer: StartShortageTransfer, orders: Record<string, ShortageOrderEntry>) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { reserve } = useReserveShortageLine()
  const reservable = useMemo(
    () => (canCreatePartsReservation(access) ? shortages.filter(canReserveFromStock) : []),
    [access, shortages],
  )
  const transferable = useMemo(
    () => (canCreateStockTransfer(access) ? transferTargets(shortages) : []),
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
      createPartsShortageOrderAction({
        label: t('shortages.order'),
        entries: Object.entries(orders).map(([key, entry]) => ({ key, label: entry.label })),
      }),
      createPartsShortageTransferAction({
        label: t('shortages.transfer'),
        entries: transferable.map(({ key, shortage, site }) => ({
          key,
          label: t('shortages.transferLine', { item: `${shortage.itemNo} ${shortage.description}`, site: site.siteName }),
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
        order: (key: string) => orders[key]?.run(),
        transfer: (key: string) => {
          const target = transferable.find((candidate) => candidate.key === key)
          if (target) startTransfer(target.shortage, target.site)
        },
      },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('shortages.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [access, orders, reservable, reserve, startTransfer, transferable, t])
}
