import { useRef, useState } from 'react'
import { type ExistingOrderConflict, visibleConflict } from '@/features/workshop/intake-form'
import { confirmedOrdersPayload } from '@/features/workshop/second-order'

/**
 * The open-order refusal of the intake dialog and the orders the advisor confirmed (AUT-4395). The confirmed ids are
 * kept across retries (another prompt may follow), so a confirmed warning is not asked again.
 */
export function useIntakeOpenOrderConflict() {
  const [conflict, setConflict] = useState<ExistingOrderConflict | null>(null)
  const confirmedRef = useRef<string[]>([])
  return {
    show: setConflict,
    hide: () => setConflict(null),
    reset: () => {
      confirmedRef.current = []
      setConflict(null)
    },
    payload: () => confirmedOrdersPayload(confirmedRef.current),
    confirm: (orderIds: string[], retry: () => unknown) => {
      confirmedRef.current = orderIds
      void retry()
    },
    /** The refusal when it belongs to what the dialog shows now, else null. */
    visible: (view: Parameters<typeof visibleConflict>[1]) => visibleConflict(conflict, view),
  }
}
