import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { compactSearchText } from '@/lib/search-normalize'
import type { WorkshopPickDrawerLine } from './pick-quantities'

type CountedResult = { kind: 'counted'; line: WorkshopPickDrawerLine; count: number }
export type PickScanResult =
  | CountedResult
  | { kind: 'complete'; line: WorkshopPickDrawerLine }
  | { kind: 'unknown'; code: string }

/** Matches a scanned code to a line, normalized like the stock search (case, spaces, hyphens ignored). */
export function findScanLine(lines: WorkshopPickDrawerLine[], code: string): WorkshopPickDrawerLine | undefined {
  const compact = compactSearchText(code)
  if (!compact) return undefined
  return lines.find((line) => compactSearchText(line.itemNo) === compact)
}

export function resolveScan(
  lines: WorkshopPickDrawerLine[],
  counts: Record<string, number>,
  code: string,
): PickScanResult {
  const line = findScanLine(lines, code)
  if (!line) return { kind: 'unknown', code: code.trim() }
  const current = counts[line.workshopTaskLineItemId] ?? 0
  if (line.openQuantity <= 0 || current >= line.openQuantity) return { kind: 'complete', line }
  return { kind: 'counted', line, count: current + 1 }
}

/** Short beep for rejected scans; silently skipped where audio is unavailable. */
export function playErrorTone(): void {
  try {
    const Ctx = window.AudioContext
    if (!Ctx) return
    const context = new Ctx()
    const oscillator = context.createOscillator()
    oscillator.type = 'square'
    oscillator.frequency.value = 220
    oscillator.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.25)
    oscillator.onended = () => void context.close()
  } catch {
    // audio is best effort
  }
}

export type PickScanFeedback = { ok: boolean; text: string } | null

export interface PickScanTexts {
  counted: (result: CountedResult) => string
  complete: (line: WorkshopPickDrawerLine) => string
  unknown: (code: string) => string
}

/** Scan mode state: quantities start at 0 on the first scan and count +1 per scan. */
export function usePickScan(
  lines: WorkshopPickDrawerLine[],
  setQuantities: (update: Record<string, string>) => void,
  texts: PickScanTexts,
) {
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  const [feedback, setFeedback] = useState<PickScanFeedback>(null)

  const scan = useCallback(
    (code: string) => {
      const base = counts ?? {}
      const result = resolveScan(lines, base, code)
      if (result.kind === 'counted') {
        const next = { ...base, [result.line.workshopTaskLineItemId]: result.count }
        setCounts(next)
        const quantities: Record<string, string> = {}
        for (const line of lines) quantities[line.workshopTaskLineItemId] = String(next[line.workshopTaskLineItemId] ?? 0)
        setQuantities(quantities)
        setFeedback({ ok: true, text: texts.counted(result) })
        return
      }
      playErrorTone()
      setFeedback({ ok: false, text: result.kind === 'complete' ? texts.complete(result.line) : texts.unknown(result.code) })
    },
    [counts, lines, setQuantities, texts],
  )

  return { scan, feedback }
}

const formatQty = (value: number) => (Number.isInteger(value) ? String(Math.trunc(value)) : String(value))

/** Scan mode wired to the drawer's quantity state; a scan clears stale form and line errors. */
export function usePickScanMode(
  lines: WorkshopPickDrawerLine[],
  onQuantities: (quantities: Record<string, string>) => void,
) {
  const { t } = useTranslation('workshop')
  const texts = useMemo<PickScanTexts>(
    () => ({
      counted: ({ line, count }) =>
        t('pick.drawer.scanCounted', { itemNo: line.itemNo, count, open: formatQty(line.openQuantity) }),
      complete: (line) => t('pick.drawer.scanComplete', { itemNo: line.itemNo }),
      unknown: (code) => t('pick.drawer.scanUnknown', { code }),
    }),
    [t],
  )
  return usePickScan(lines, onQuantities, texts)
}
