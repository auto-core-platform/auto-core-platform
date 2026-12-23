import * as React from 'react'

import type { PriceLossAcceptance } from './data-import-loss-acceptance'

/** Row numbers the user ticked, with the toggle of one row's checkbox. */
export function useAcceptedRows(): [
  number[],
  React.Dispatch<React.SetStateAction<number[]>>,
  (rowNo: number, accepted: boolean) => void,
] {
  const [rowNumbers, setRowNumbers] = React.useState<number[]>([])
  const toggleRow = React.useCallback((rowNo: number, accepted: boolean) => {
    setRowNumbers((prev) =>
      accepted ? [...prev, rowNo] : prev.filter((number) => number !== rowNo),
    )
  }, [])
  return [rowNumbers, setRowNumbers, toggleRow]
}

/** Which loss rows of the current dry run the user has confirmed. */
export function usePriceLossAcceptance(): {
  priceLosses: PriceLossAcceptance
  resetPriceLosses: () => void
} {
  const [acceptAll, setAcceptAll] = React.useState(false)
  const [acceptedRowNumbers, setAcceptedRowNumbers, onToggleRow] = useAcceptedRows()

  const resetPriceLosses = React.useCallback(() => {
    setAcceptAll(false)
    setAcceptedRowNumbers([])
  }, [setAcceptedRowNumbers])

  const priceLosses = React.useMemo(
    () => ({ acceptAll, acceptedRowNumbers, onAcceptAllChange: setAcceptAll, onToggleRow }),
    [acceptAll, acceptedRowNumbers, onToggleRow],
  )

  return { priceLosses, resetPriceLosses }
}
