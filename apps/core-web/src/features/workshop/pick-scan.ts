import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatQuantity, formatQuantityInput } from '@/lib/format/display'
import { parseGermanQuantity } from '@/lib/german-quantity'
import { compactSearchText } from '@/lib/search-normalize'
import { isFractionalUnit, parsePickQuantity } from './pick-units'
import type { WorkshopPickDrawerLine } from './pick-quantities'
import { usePickScanUnmatched, type PickScanTotes } from './pick-scan-unmatched'

type CountedResult = { kind: 'counted'; line: WorkshopPickDrawerLine; count: number }
export type PickScanResult =
  | CountedResult
  | { kind: 'complete' | 'invalid'; line: WorkshopPickDrawerLine }
  | { kind: 'unknown'; code: string }
  /** The code stands for several parts; `lines` holds one line of each. */
  | { kind: 'ambiguous'; code: string; lines: WorkshopPickDrawerLine[] }

/** Shorter codes are too ambiguous for an OE number (same limit as the article search). */
const MIN_OE_LENGTH = 4

/** A carton code (GTIN-14) is the EAN padded with zeros. */
const trimGtin = (compact: string) => (/^\d{8,14}$/.test(compact) ? compact.replace(/^0+/, '') : compact)

/**
 * All lines whose part number or EAN equals the scanned code, normalized like the stock search; without such a hit,
 * the lines that carry it as OE number.
 */
export function findScanLines(lines: WorkshopPickDrawerLine[], code: string): WorkshopPickDrawerLine[] {
  const compact = compactSearchText(code)
  if (!compact) return []
  const exact = lines.filter(
    (line) =>
      compactSearchText(line.itemNo) === compact ||
      (!!line.ean && trimGtin(compactSearchText(line.ean)) === trimGtin(compact)),
  )
  if (exact.length > 0 || compact.length < MIN_OE_LENGTH) return exact
  return lines.filter((line) => line.oemCodes?.some((oe) => compactSearchText(oe) === compact))
}

const partKey = (line: WorkshopPickDrawerLine) => compactSearchText(line.itemNo)

const parseCount = (value: string | undefined): number => Math.max(0, parseGermanQuantity(value ?? '') || 0)

/** The most a scan or a typed number may set: the "Offen" quantity (without ordered parts), in whole units for pieces. */
const scanLimit = (line: WorkshopPickDrawerLine) =>
  isFractionalUnit(line.unit) ? line.displayOpenQuantity : Math.floor(line.displayOpenQuantity)

/** Litres, metres and kilograms: the whole open quantity, keeping what is already entered; pieces: +1. */
function nextCount(line: WorkshopPickDrawerLine, current: number): number {
  if (!isFractionalUnit(line.unit)) return Math.min(Math.floor(current) + 1, scanLimit(line))
  return current > 0 ? current : scanLimit(line)
}

/** Counts onto the first of the lines of one part that still has open quantity. */
function countOnto(matches: WorkshopPickDrawerLine[], quantities: Record<string, string>): PickScanResult {
  const open = matches
    .map((line) => ({ line, current: parseCount(quantities[line.workshopTaskLineItemId]) }))
    .filter(({ line, current }) => current < scanLimit(line))
  // An entered litre quantity stays; another untouched line of the same part is filled first.
  const next = open.find(({ line, current }) => current === 0 || !isFractionalUnit(line.unit)) ?? open[0]
  if (!next) return { kind: 'complete', line: matches[0] }
  return { kind: 'counted', line: next.line, count: nextCount(next.line, next.current) }
}

/** `quantities` is the visible field state. */
export function resolveScan(
  lines: WorkshopPickDrawerLine[],
  quantities: Record<string, string>,
  code: string,
): PickScanResult {
  const matches = findScanLines(lines, code)
  if (matches.length === 0) return { kind: 'unknown', code: code.trim() }
  const parts = new Map(matches.map((line) => [partKey(line), line]))
  if (parts.size > 1) return { kind: 'ambiguous', code: code.trim(), lines: [...parts.values()] }
  return countOnto(matches, quantities)
}

/** The answer to "which part?": counts onto the lines of the chosen one. */
export function resolveChoice(
  lines: WorkshopPickDrawerLine[],
  quantities: Record<string, string>,
  chosen: WorkshopPickDrawerLine,
): PickScanResult {
  return countOnto(lines.filter((line) => partKey(line) === partKey(chosen)), quantities)
}

/** A quantity is short ("1500", "1.200,5"); barcodes (EAN) are longer. */
const TYPED_QUANTITY_PATTERN = /^(\d{1,4}([.,]\d*)?|[1-9]\d{0,2}\.\d{3},\d+)$/

export type PickTypedQuantity = Extract<PickScanResult, { line: WorkshopPickDrawerLine }>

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

export type PickScanMessage = { ok: boolean; text: string }
export type PickScanFeedback = (PickScanMessage & { choices?: WorkshopPickDrawerLine[] }) | null

export interface PickScanTexts {
  counted: (result: CountedResult) => string
  complete: (line: WorkshopPickDrawerLine) => string
  unknown: (code: string) => string
  ambiguous: (code: string) => string
  invalid: (line: WorkshopPickDrawerLine) => string
}

/** Answers a code that no line matches: a tote label, a foreign part or nothing known. */
export type ResolveUnmatchedScan = (code: string) => PickScanMessage | Promise<PickScanMessage>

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
  resolveUnmatched?: ResolveUnmatchedScan,
) {
  const [lastLineId, setLastLineId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<PickScanFeedback>(null)
  // A late answer must not replace the message of a newer scan.
  const latest = useRef(0)

  const show = useCallback((message: PickScanFeedback) => {
    if (message && !message.ok) playErrorTone()
    setFeedback(message)
  }, [])

  const baseQuantities = useCallback(
    (typed: Record<string, string>): Record<string, string> => {
      const untouched = started
        ? defaults
        : Object.fromEntries(lines.map((line) => [line.workshopTaskLineItemId, '0']))
      return { ...untouched, ...typed }
    },
    [started, defaults, lines],
  )

  const answerUnmatched = useCallback(
    (code: string) => {
      const id = latest.current
      const answer = resolveUnmatched?.(code) ?? { ok: false, text: texts.unknown(code) }
      if (!(answer instanceof Promise)) return show(answer)
      setFeedback(null)
      void answer.then((message) => {
        if (latest.current === id) show(message)
      })
    },
    [resolveUnmatched, texts, show],
  )

  const apply = useCallback(
    (result: PickScanResult, base: Record<string, string>) => {
      latest.current += 1
      setLastLineId('line' in result ? result.line.workshopTaskLineItemId : null)
      if (result.kind === 'counted') {
        // Litre fields are text fields in German notation; piece fields are number inputs.
        const lineId = result.line.workshopTaskLineItemId
        setEdits({ ...base, [lineId]: formatQuantityInput(result.count) }, lineId)
        return show({ ok: true, text: texts.counted(result) })
      }
      if (result.kind === 'unknown') return answerUnmatched(result.code)
      if (result.kind === 'ambiguous') {
        return show({ ok: false, text: texts.ambiguous(result.code), choices: result.lines })
      }
      show({ ok: false, text: texts[result.kind](result.line) })
    },
    [setEdits, texts, show, answerUnmatched],
  )

  const scan = useCallback(
    (code: string, typed: Record<string, string> = edits) => {
      const base = baseQuantities(typed)
      apply(resolveTypedQuantity(lines, lastLineId, code) ?? resolveScan(lines, base, code), base)
    },
    [edits, baseQuantities, apply, lines, lastLineId],
  )

  const choose = useCallback(
    (chosen: WorkshopPickDrawerLine) => {
      const base = baseQuantities(edits)
      apply(resolveChoice(lines, base, chosen), base)
    },
    [edits, baseQuantities, apply, lines],
  )

  /** Forgets the message and the last scanned line, after the counts were discarded. */
  const reset = useCallback(() => {
    latest.current += 1
    setLastLineId(null)
    setFeedback(null)
  }, [])

  return { scan, choose, feedback, reset }
}

/** Scan mode wired to the drawer's quantity state. */
export function usePickScanMode(
  lines: WorkshopPickDrawerLine[],
  defaults: Record<string, string>,
  edits: Record<string, string>,
  started: boolean,
  onQuantities: SetScannedQuantities,
  orderId: string | null,
  totes: PickScanTotes,
) {
  const { t } = useTranslation('workshop')
  const texts = useMemo<PickScanTexts>(
    () => ({
      counted: ({ line, count }) =>
        t('pick.drawer.scanCounted', {
          itemNo: line.itemNo,
          counted: formatQuantity(count),
          open: formatQuantity(line.displayOpenQuantity),
        }),
      complete: (line) => t('pick.drawer.scanComplete', { itemNo: line.itemNo }),
      unknown: (code) => t('pick.drawer.scanUnknown', { code }),
      ambiguous: (code) => t('pick.drawer.scanAmbiguous', { code }),
      invalid: (line) =>
        t(isFractionalUnit(line.unit) ? 'pick.drawer.qtyInvalidDecimal' : 'pick.drawer.qtyInvalid', {
          itemNo: line.itemNo,
        }),
    }),
    [t],
  )
  const resolveUnmatched = usePickScanUnmatched(orderId, totes)
  return usePickScan(lines, defaults, edits, onQuantities, texts, started, resolveUnmatched)
}
