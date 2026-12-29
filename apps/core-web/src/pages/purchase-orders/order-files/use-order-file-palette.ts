import { useCallback, useEffect, useRef } from 'react'
import { setOrderFilePaletteActions, type OrderFileAction } from '@/features/actions/order-file-actions'

/** Collects the actions of all rows of the open order, so Cmd+K and the menus of the page offer the same ones as the card. */
export function useOrderFilePalette(orderId: string, onActions?: (actions: OrderFileAction[]) => void) {
  const rows = useRef(new Map<string, OrderFileAction[]>())
  const publish = useCallback(() => {
    const actions = [...rows.current.values()].flat()
    setOrderFilePaletteActions({ orderId, actions })
    onActions?.(actions)
  }, [orderId, onActions])

  useEffect(() => () => setOrderFilePaletteActions(null), [orderId])

  return useCallback(
    (settingId: string, actions: OrderFileAction[]) => {
      rows.current.set(settingId, actions)
      publish()
      return () => {
        rows.current.delete(settingId)
        publish()
      }
    },
    [publish],
  )
}
