import { useCallback, useEffect, useRef } from 'react'
import { setOrderFilePaletteActions, type OrderFileAction } from '@/features/actions/order-file-actions'

/** Collects the actions of all rows of the open order, so Cmd+K offers the same ones as the card. */
export function useOrderFilePalette(orderId: string) {
  const rows = useRef(new Map<string, OrderFileAction[]>())
  const publish = useCallback(() => {
    setOrderFilePaletteActions({ orderId, actions: [...rows.current.values()].flat() })
  }, [orderId])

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
