import { useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { addScanKey, isScanBurst, type ScanBurst } from '@/features/workshop/pick-scan-keys'
import { compactSearchText } from '@/lib/search-normalize'
import type { InventoryCountLine } from '@/api/inventory-counts'
import { filterLines, type LineFilter } from './inventory-count-logic'

/** Shorter codes cannot be told apart from a quantity. */
const MIN_KNOWN_CODE_LENGTH = 4

/** Lines whose part number, EAN or OEM number is exactly the scanned code (spaces, hyphens and case ignored). */
export function findScannedLines(lines: readonly InventoryCountLine[], code: string): InventoryCountLine[] {
  const wanted = compactSearchText(code)
  if (wanted.length < MIN_KNOWN_CODE_LENGTH) return []
  return lines.filter((line) => [line.sku, line.ean, ...line.oemNormalized].some((own) => !!own && compactSearchText(own) === wanted))
}

/** The filtered list, keeping the line whose entry is still open even when the filter no longer matches it. */
export function linesWithHeld(lines: readonly InventoryCountLine[], search: string, filter: LineFilter, heldId: string | null): InventoryCountLine[] {
  const matching = filterLines(lines, search, filter)
  if (!heldId) return matching
  const shown = new Set(matching.map((line) => line.id))
  return filterLines(lines, search, 'all').filter((line) => line.id === heldId || shown.has(line.id))
}

const isTypedCharacter = (event: KeyboardEvent) => event.key.length === 1 && !event.metaKey && (!event.ctrlKey || event.altKey)

/**
 * Enter in a quantity field: input at scanner speed, or a number known from this count, is the next scan and never a
 * quantity (AUT-3158). The field gets back what it held before; only the button saves a typed number that equals a code.
 */
function useScanKeys(setValue: (value: string) => void, isKnownCode: (code: string) => boolean, onScan: (code: string) => void) {
  const burstRef = useRef<ScanBurst<string> | null>(null)
  return (event: KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    if (event.key !== 'Enter') {
      if (isTypedCharacter(event)) burstRef.current = addScanKey(burstRef.current, event.key, event.timeStamp, () => input.value)
      return
    }
    const burst = burstRef.current
    burstRef.current = null
    const scanned = isScanBurst(burst, event.timeStamp)
    const code = scanned ? burst.code : input.value
    if (!scanned && !isKnownCode(code)) return
    event.preventDefault()
    const before = scanned ? burst.start : ''
    // Emptying first also clears what a number field shows but does not report (letters such as "e-").
    input.value = ''
    input.value = before
    setValue(before)
    onScan(code)
  }
}

export type QuantityScanFlow = {
  isKnownCode: (code: string) => boolean
  /** The count already has a conspicuous quantity for this line. */
  isImplausible: (lineId: string) => boolean
  /** Shows and focuses the position of a code scanned into a quantity field. */
  moveToScan: (code: string) => void
}

/**
 * Scan handling of one quantity field: while its entry is being saved or waits for the confirmation of a conspicuous
 * quantity, a scan changes nothing and the focus stays; otherwise it names the open position and moves on.
 */
export function useQuantityFieldScan(line: InventoryCountLine, setValue: (value: string) => void, flow: QuantityScanFlow) {
  const { t } = useTranslation('inventory')
  const [awaiting, setAwaiting] = useState(false)
  const saving = useRef(false)
  const saved = useRef(false)

  const onScan = (code: string) => {
    const details = { sku: line.sku }
    if (saving.current) toast.warning(t('inventoryCounts.detail.scanWhileSaving', details))
    else if (awaiting && line.implausible) toast.warning(t('inventoryCounts.detail.scanUnconfirmed', details))
    else {
      if (!saved.current) toast.warning(t('inventoryCounts.detail.scanQuantityMissing', details))
      flow.moveToScan(code)
    }
  }
  const onKeyDown = useScanKeys(setValue, flow.isKnownCode, onScan)

  return {
    onKeyDown,
    onBlur: () => {
      saved.current = false
    },
    submitStarted: () => {
      saving.current = true
    },
    submitFailed: () => {
      saving.current = false
    },
    /** True when the saved quantity is conspicuous and has to be confirmed before anything moves on. */
    submitSaved: (serverHasIt: boolean) => {
      saving.current = false
      saved.current = true
      const confirm = serverHasIt && flow.isImplausible(line.id)
      setAwaiting(confirm)
      return confirm
    },
  }
}
