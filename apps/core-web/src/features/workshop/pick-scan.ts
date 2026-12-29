import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseDecimalInput } from '@/lib/decimal-input'
import { formatQuantityInput, formatQuantityLocalized } from '@/lib/format/display'
import { compactSearchText } from '@/lib/search-normalize'
import { isFractionalUnit, parsePickQuantity } from './pick-units'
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

const parseCount = (value: string | undefined): number => Math.max(0, parseDecimalInput(value ?? '') ?? 0)

/** The most a scan or a typed number may set: the "Offen" quantity (without ordered parts), in whole units for pieces. */
const scanLimit = (line: WorkshopPickDrawerLine) =>
  isFractionalUnit(line.unit) ? line.displayOpenQuantity : Math.floor(line.displayOpenQuantity)

/** Litres, metres and kilograms: the whole open quantity, keeping what is already entered; pieces: +1. */
function nextCount(line: WorkshopPickDrawerLine, current: number): number {
  if (!isFractionalUnit(line.unit)) return Math.min(Math.floor(current) + 1, scanLimit(line))
  return current > 0 ? current : scanLimit(line)
}

/** Counts onto the first matching line that still has open quantity; `quantities` is the visible field state. */
export function resolveScan(
  lines: WorkshopPickDrawerLine[],
  quantities: Record<string, string>,
  code: string,
): PickScanResult {
  const matches = findScanLines(lines, code)
  if (matches.length === 0) return { kind: 'unknown', code: code.trim() }
  const open = matches
    .map((line) => ({ line, current: parseCount(quantities[line.workshopTaskLineItemId]) }))
    .filter(({ line, current }) => current < scanLimit(line))
  // An entered litre quantity stays; another untouched line of the same part is filled first.
  const next = open.find(({ line, current }) => current === 0 || !isFractionalUnit(line.unit)) ?? open[0]
  if (!next) return { kind: 'complete', line: matches[0] }
  return { kind: 'counted', line: next.line, count: nextCount(next.line, next.current) }
}

/** A quantity has at most four digits before the comma; barcodes (EAN) are longer. */
const TYPED_QUANTITY_PATTERN = /^\d{1,4}([.,]\d*)?$/

export type PickTypedQuantity = CountedResult | { kind: 'complete' | 'invalid'; line: WorkshopPickDrawerLine }

/**
 * A number typed after a scan is the quantity of the last scanned line, capped at its open quantity. Null when the
 * input is a code: no line was scanned, it matches a part, or it is not a short number.
 */
export function resolveTypedQuantity(
  lines: WorkshopPickDrawerLine[],
  lastLineId: string | null,
  input: string,
): PickTypedQuantity | null {
  const raw = input.trim()
  const line = lines.find((entry) => entry.workshopTaskLineItemId === lastLineId)
  if (!line || !TYPED_QUANTITY_PATTERN.test(raw) || findScanLines(lines, raw).length > 0) return null
  // Nothing can be picked on a fully picked or fully ordered line.
  if (scanLimit(line) <= 0) return { kind: 'complete', line }
  const quantity = parsePickQuantity(raw, line.unit)
  if (quantity === null) return { kind: 'invalid', line }
  return { kind: 'counted', line, count: Math.min(quantity, scanLimit(line)) }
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
  invalid: (line: WorkshopPickDrawerLine) => string
}

/** Receives the new field state and the line that was counted. */
type SetScannedQuantities = (quantities: Record<string, string>, lineId: string) => void

/**
 * Scan mode: the first scan sets every untouched line to 0 (only scanned or typed parts count); afterwards the visible
 * quantity fields are the single source of truth, so manual edits survive and later scans build on them. A number
 * entered after a scan sets the quantity of that line.
 */
export function usePickScan(
  lines: WorkshopPickDrawerLine[],
  defaults: Record<string, string>,
  edits: Record<string, string>,
  setEdits: SetScannedQuantities,
  texts: PickScanTexts,
  /** A line was already scanned (saved with the draft, so it survives a reload). */
  started: boolean,
) {
  const [lastLineId, setLastLineId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<PickScanFeedback>(null)
  // A success without a started count means the draft was discarded: forget the message and the last line.
  const isDiscarded = !started && feedback?.ok === true

  const scan = useCallback(
    (code: string, typed: Record<string, string> = edits) => {
      const untouched = started
        ? defaults
        : Object.fromEntries(lines.map((line) => [line.workshopTaskLineItemId, '0']))
      const base: Record<string, string> = { ...untouched, ...typed }
      const result = resolveTypedQuantity(lines, isDiscarded ? null : lastLineId, code) ?? resolveScan(lines, base, code)
      setLastLineId(result.kind === 'unknown' ? null : result.line.workshopTaskLineItemId)
      if (result.kind === 'counted') {
        // Litre fields are text fields in German notation; piece fields are number inputs.
        const lineId = result.line.workshopTaskLineItemId
        setEdits({ ...base, [lineId]: formatQuantityInput(result.count) }, lineId)
        setFeedback({ ok: true, text: texts.counted(result) })
        return
      }
      playErrorTone()
      setFeedback({
        ok: false,
        text: result.kind === 'unknown' ? texts.unknown(result.code) : texts[result.kind](result.line),
      })
    },
    [started, lastLineId, isDiscarded, defaults, edits, lines, setEdits, texts],
  )

  return { scan, feedback: isDiscarded ? null : feedback }
}

/** Scan mode wired to the drawer's quantity state. */
export function usePickScanMode(
  lines: WorkshopPickDrawerLine[],
  defaults: Record<string, string>,
  edits: Record<string, string>,
  started: boolean,
  onQuantities: SetScannedQuantities,
) {
  const { t, i18n } = useTranslation('workshop')
  const texts = useMemo<PickScanTexts>(
    () => ({
      counted: ({ line, count }) =>
        t('pick.drawer.scanCounted', {
          itemNo: line.itemNo,
          counted: formatQuantityLocalized(count, i18n.language),
          open: formatQuantityLocalized(line.displayOpenQuantity, i18n.language),
        }),
      complete: (line) => t('pick.drawer.scanComplete', { itemNo: line.itemNo }),
      unknown: (code) => t('pick.drawer.scanUnknown', { code }),
      invalid: (line) =>
        t(isFractionalUnit(line.unit) ? 'pick.drawer.qtyInvalidDecimal' : 'pick.drawer.qtyInvalid', {
          itemNo: line.itemNo,
        }),
    }),
    [t, i18n.language],
  )
  return usePickScan(lines, defaults, edits, onQuantities, texts, started)
}
