import { useRef, useState } from 'react'
import type { WorkshopPickDrawerLine } from './pick-quantities'

/**
 * Unbooked state of the pick window, saved per order on the device (AUT-4082): a locked device, Escape or a reload
 * must not lose counted parts. Only line ids and quantities are stored.
 */
export interface PickDraft {
  /** Quantity fields that differ from "follow the prefill". */
  edits: Record<string, string>
  /** Line ids somebody scanned or typed; every other quantity is only prefilled. */
  counted: string[]
  scanStarted: boolean
  /** The order lines at the time counting began; null while there is nothing to save. */
  signature: string | null
}

const EMPTY_PICK_DRAFT: PickDraft = { edits: {}, counted: [], scanStarted: false, signature: null }

const storageKey = (orderId: string) => `acp:pick-draft:${orderId}`

const hasContent = (draft: PickDraft) =>
  draft.scanStarted || draft.counted.length > 0 || Object.keys(draft.edits).length > 0

/** What the counting depends on: line, article, ordered and already staged quantity. */
export function pickLinesSignature(lines: WorkshopPickDrawerLine[]): string {
  return lines
    .map((line) => [line.workshopTaskLineItemId, line.itemNo, line.requiredQuantity, line.pickedQuantity].join(':'))
    .sort()
    .join('|')
}

function readPickDraft(orderId: string | null): PickDraft {
  if (!orderId) return EMPTY_PICK_DRAFT
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey(orderId)) ?? 'null') as PickDraft | null
    if (!stored?.edits || typeof stored.edits !== 'object' || !Array.isArray(stored.counted)) return EMPTY_PICK_DRAFT
    return stored
  } catch {
    return EMPTY_PICK_DRAFT
  }
}

function writePickDraft(orderId: string, draft: PickDraft): void {
  try {
    if (hasContent(draft)) window.localStorage.setItem(storageKey(orderId), JSON.stringify(draft))
    else window.localStorage.removeItem(storageKey(orderId))
  } catch {
    // Storage can be blocked; the counts then live only as long as the window.
  }
}

/** A quantity typed by hand: the line counts as checked unless the field was emptied. */
export function withTypedQuantity(draft: PickDraft, lineId: string, value: string): PickDraft {
  const others = draft.counted.filter((id) => id !== lineId)
  return {
    ...draft,
    edits: { ...draft.edits, [lineId]: value },
    counted: value.trim() ? [...others, lineId] : others,
  }
}

/** Quantities after a counted scan of `lineId`. */
export function withScannedQuantities(draft: PickDraft, edits: Record<string, string>, lineId: string): PickDraft {
  const counted = draft.counted.includes(lineId) ? draft.counted : [...draft.counted, lineId]
  return { ...draft, edits, counted, scanStarted: true }
}

/**
 * The draft of one order. Every change is written at once, not in an effect: the device may lock and the window may
 * close right after. Without a loaded order there is nothing to compare the saved lines with.
 */
export function usePickDraft(orderId: string | null, lines: WorkshopPickDrawerLine[], isOrderLoaded: boolean) {
  const [draft, setDraft] = useState(() => readPickDraft(orderId))
  const latest = useRef(draft)
  const signature = isOrderLoaded ? pickLinesSignature(lines) : null

  const commit = (next: PickDraft) => {
    latest.current = next
    if (orderId) writePickDraft(orderId, next)
    setDraft(next)
  }
  const update = (change: (current: PickDraft) => PickDraft) => {
    const next = change(latest.current)
    commit({ ...next, signature: hasContent(next) ? (next.signature ?? signature) : null })
  }

  return {
    draft,
    update,
    discard: () => commit(EMPTY_PICK_DRAFT),
    isSaved: hasContent(draft),
    hasOrderChanged: draft.signature !== null && signature !== null && draft.signature !== signature,
  }
}
