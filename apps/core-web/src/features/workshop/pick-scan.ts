import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseLocalizedNumber } from '@/lib/localized-number'
import { compactSearchText } from '@/lib/search-normalize'
import type { WorkshopPickDrawerLine } from './pick-quantities'

type CountedResult = { kind: 'counted'; line: WorkshopPickDrawerLine; count: number }
export type PickScanResult =
  | CountedResult
  | { kind: 'complete'; line: WorkshopPickDrawerLine }
  | { kind: 'unknown'; code: string }

/** All lines whose part number or EAN equals the scanned code, normalized like the stock search. */
export function findScanLines(lines: WorkshopPickDrawerLine[], code: string): WorkshopPickDrawerLine[] {
  const compact = compactSearchText(code)
  if (!compact) return []
  return lines.filter(
    (line) => compactSearchText(line.itemNo) === compact || (!!line.ean && compactSearchText(line.ean) === compact),
  )
}

const parseCount = (value: string | undefined, language: string): number => {
  const parsed = parseLocalizedNumber(value ?? '', language)
  return parsed.status === 'ok' && parsed.value > 0 ? Math.trunc(parsed.value) : 0
}

/** Counts +1 onto the first matching line that still has open quantity; `quantities` is the visible field state. */
export function resolveScan(
  lines: WorkshopPickDrawerLine[],
  quantities: Record<string, string>,
  code: string,
  language: string,
): PickScanResult {
  const matches = findScanLines(lines, code)
  if (matches.length === 0) return { kind: 'unknown', code: code.trim() }
  for (const line of matches) {
    const current = parseCount(quantities[line.workshopTaskLineItemId], language)
    if (line.openQuantity > 0 && current < line.openQuantity) return { kind: 'counted', line, count: current + 1 }
  }
  return { kind: 'complete', line: matches[0] }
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

/**
 * Scan mode: the first scan sets every untouched line to 0 (only scanned or typed parts count); afterwards the visible
 * quantity fields are the single source of truth, so manual edits survive and later scans build on them.
 */
export function usePickScan(
  lines: WorkshopPickDrawerLine[],
  defaults: Record<string, string>,
  edits: Record<string, string>,
  setEdits: (update: Record<string, string>) => void,
  texts: PickScanTexts,
  language: string,
) {
  const [started, setStarted] = useState(false)
  const [feedback, setFeedback] = useState<PickScanFeedback>(null)

  const scan = useCallback(
    (code: string, typed: Record<string, string> = edits) => {
      const untouched = started
        ? defaults
        : Object.fromEntries(lines.map((line) => [line.workshopTaskLineItemId, '0']))
      const base: Record<string, string> = { ...untouched, ...typed }
      const result = resolveScan(lines, base, code, language)
      if (result.kind === 'counted') {
        setStarted(true)
        setEdits({ ...base, [result.line.workshopTaskLineItemId]: String(result.count) })
        setFeedback({ ok: true, text: texts.counted(result) })
        return
      }
      playErrorTone()
      setFeedback({ ok: false, text: result.kind === 'complete' ? texts.complete(result.line) : texts.unknown(result.code) })
    },
    [started, defaults, edits, lines, setEdits, texts, language],
  )

  return { scan, feedback }
}

const formatQty = (value: number) => (Number.isInteger(value) ? String(Math.trunc(value)) : String(value))

/** Scan mode wired to the drawer's quantity state. */
export function usePickScanMode(
  lines: WorkshopPickDrawerLine[],
  defaults: Record<string, string>,
  edits: Record<string, string>,
  onQuantities: (quantities: Record<string, string>) => void,
) {
  const { t, i18n } = useTranslation('workshop')
  const texts = useMemo<PickScanTexts>(
    () => ({
      counted: ({ line, count }) =>
        t('pick.drawer.scanCounted', { itemNo: line.itemNo, count, open: formatQty(line.openQuantity) }),
      complete: (line) => t('pick.drawer.scanComplete', { itemNo: line.itemNo }),
      unknown: (code) => t('pick.drawer.scanUnknown', { code }),
    }),
    [t],
  )
  return usePickScan(lines, defaults, edits, onQuantities, texts, i18n.language)
}
