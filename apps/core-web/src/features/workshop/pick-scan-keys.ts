import { useRef, type KeyboardEvent, type RefObject } from 'react'

/** A keyboard scanner sends its characters within a few ms; people do not type several keys this close together. */
const SCAN_MAX_KEY_GAP_MS = 50
/**
 * A wireless scanner can stall inside one code. After three characters at scanner speed (nobody types those), a longer gap
 * still belongs to the code: splitting it there would drop the leading digits and leave them in the quantity field.
 */
const SCAN_MAX_STALL_MS = 150
const SCAN_STALL_MIN_LENGTH = 3
const SCAN_MIN_LENGTH = 4

export interface ScanBurst<T> {
  code: string
  lastAt: number
  /** State before the first character of the burst. */
  start: T
}

const maxGap = (burst: ScanBurst<unknown>) =>
  (burst.code.length >= SCAN_STALL_MIN_LENGTH ? SCAN_MAX_STALL_MS : SCAN_MAX_KEY_GAP_MS)

/** Appends a typed character; a pause longer than a scanner's starts a new burst. */
export function addScanKey<T>(burst: ScanBurst<T> | null, key: string, at: number, start: () => T): ScanBurst<T> {
  if (burst && at - burst.lastAt <= maxGap(burst)) return { ...burst, code: burst.code + key, lastAt: at }
  return { code: key, lastAt: at, start: start() }
}

/** Whether the Enter at `at` ends a scanner burst rather than manual typing. */
export function isScanBurst<T>(burst: ScanBurst<T> | null, at: number): burst is ScanBurst<T> {
  return burst !== null && burst.code.length >= SCAN_MIN_LENGTH && at - burst.lastAt <= maxGap(burst)
}

type BurstStart<T> = { snapshot: T; fieldValue: string | null }

interface PickScanKeysOptions<T> {
  scanInputRef: RefObject<HTMLInputElement | null>
  isPickEligible: boolean
  isPending: boolean
  lineCount: number
  canConfirm: boolean
  /** The quantity state, taken before a burst and put back when it turns out to be a scan. */
  snapshot: T
  restore: (snapshot: T) => void
  onScan: (code: string, snapshot: T) => void
  onConfirm: () => void
}

const isTypedCharacter = (event: KeyboardEvent) =>
  // AltGr arrives as Ctrl+Alt and still types a character.
  event.key.length === 1 && !event.metaKey && (!event.ctrlKey || event.altKey)

const consume = (event: KeyboardEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Keyboard rules of the pick drawer (AUT-4078): a scan counts wherever the cursor is, Enter in a field never books
 * and returns to the scan field, only the button or Ctrl/Cmd+Enter confirm.
 */
export function usePickScanKeys<T>(options: PickScanKeysOptions<T>) {
  const burstRef = useRef<ScanBurst<BurstStart<T>> | null>(null)

  const takeScan = (event: KeyboardEvent, burst: ScanBurst<BurstStart<T>>, target: EventTarget) => {
    consume(event)
    if (!options.isPickEligible || options.isPending || options.lineCount === 0) return
    // Undo what the scanner wrote into a quantity field before counting.
    if (target instanceof HTMLInputElement && burst.start.fieldValue !== null) target.value = burst.start.fieldValue
    options.restore(burst.start.snapshot)
    options.onScan(burst.code, burst.start.snapshot)
    options.scanInputRef.current?.focus()
  }

  const handleEnter = (event: KeyboardEvent, burst: ScanBurst<BurstStart<T>> | null) => {
    const { target } = event
    if (event.ctrlKey || event.metaKey) {
      consume(event)
      if (options.canConfirm) options.onConfirm()
    } else if (target === options.scanInputRef.current) {
      return
    } else if (isScanBurst(burst, event.timeStamp)) {
      takeScan(event, burst, target)
    } else if (target instanceof HTMLInputElement) {
      event.preventDefault()
      options.scanInputRef.current?.focus()
    }
  }

  return (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    // Portals (tote search) bubble through React but are not part of the drawer form.
    if (!event.currentTarget.contains(target)) return
    if (event.key === 'Enter') {
      const burst = burstRef.current
      burstRef.current = null
      handleEnter(event, burst)
    } else if (isTypedCharacter(event)) {
      burstRef.current = addScanKey(burstRef.current, event.key, event.timeStamp, () => ({
        snapshot: options.snapshot,
        fieldValue: target instanceof HTMLInputElement ? target.value : null,
      }))
    }
  }
}
