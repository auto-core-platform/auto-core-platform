import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchInventoryCountProtocol, type InventoryCountProtocol } from '@/api/inventory-counts'
import { getErrorMessage } from '@/lib/error-utils'
import { exportInventoryProtocol } from './inventory-count-export'

/**
 * Loads the protocol fresh for each export or print. While `sheet` is set the page renders the protocol instead
 * of the count sheet, so the print dialog only ever holds one of them.
 */
export function useInventoryCountProtocol(countId: string) {
  const { t } = useTranslation('inventory')
  const [sheet, setSheet] = useState<InventoryCountProtocol | null>(null)
  const busy = useRef(false)

  const withProtocol = useCallback(
    async (consume: (protocol: InventoryCountProtocol) => void) => {
      if (busy.current) return
      busy.current = true
      try {
        consume(await fetchInventoryCountProtocol(countId))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('inventoryCounts.errors.protocolFailed')))
      } finally {
        busy.current = false
      }
    },
    [countId, t],
  )

  useEffect(() => {
    const clear = () => setSheet(null)
    window.addEventListener('afterprint', clear)
    return () => window.removeEventListener('afterprint', clear)
  }, [])

  const exportCsv = useCallback(() => void withProtocol((protocol) => exportInventoryProtocol(protocol, t)), [withProtocol, t])
  const printProtocol = useCallback(
    () =>
      void withProtocol((protocol) => {
        flushSync(() => setSheet(protocol))
        window.print()
      }),
    [withProtocol],
  )
  const printCountSheet = useCallback(() => {
    flushSync(() => setSheet(null))
    window.print()
  }, [])

  return { sheet, exportCsv, printProtocol, printCountSheet }
}
