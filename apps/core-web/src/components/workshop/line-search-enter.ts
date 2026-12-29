/** What the search found for one text, as far as Enter needs it. */
export interface LineSearchAnswer<Part extends SearchedPart = SearchedPart> {
  parts: readonly Part[]
  laborCount: number
  feeCount: number
}

export interface SearchedPart {
  supplierPartNumber: string
  oemNumber?: string | null
  catalogItemId?: string | null
  /** AUT-4058: the last part of the chain of a superseded part. */
  supersededBy?: { catalogItemId: string }
}

export type EnterDecision<Part> =
  /** The one part that is meant: goes onto the task at once, so the next scan can follow. */
  | { kind: 'add'; part: Part }
  /** Several hits, or one that is no part: the user chooses. */
  | { kind: 'choose' }
  | { kind: 'none' }

/** Scanners and people write the same number with and without separators. */
export function normalizePartNumber(text: string): string {
  return text.replace(/[\s.\-/]/g, '').toUpperCase()
}

/** One word with at least three digits, or groups that are mostly digits: more likely a part number than a description. */
export function looksLikePartNumber(text: string): boolean {
  const compact = normalizePartNumber(text)
  if (compact.length < 4 || !/^[0-9A-Z]+$/.test(compact)) return false
  const digits = compact.replace(/\D/g, '').length
  return digits >= 3 && (digits * 2 >= compact.length || !/\s/.test(text.trim()))
}

function isNumberOf(part: SearchedPart, wanted: string): boolean {
  return [part.supplierPartNumber, part.oemNumber].some((number) => Boolean(number) && normalizePartNumber(number!) === wanted)
}

/** AUT-4058: a superseded number means the current part of its chain, when the answer holds it. */
export function currentPart<Part extends SearchedPart>(part: Part, parts: readonly Part[]): Part {
  const successorId = part.supersededBy?.catalogItemId
  return parts.find((candidate) => candidate.catalogItemId === successorId && successorId !== undefined) ?? part
}

/** What Enter does with the answer of the search (AUT-4056). An exact number wins over other hits that contain it. */
export function decideSearchEnter<Part extends SearchedPart>(text: string, answer: LineSearchAnswer<Part>): EnterDecision<Part> {
  const { parts, laborCount, feeCount } = answer
  const hits = parts.length + laborCount + feeCount
  if (hits === 0) return { kind: 'none' }
  const exact = parts.filter((part) => isNumberOf(part, normalizePartNumber(text)))
  if (exact.length === 1) return { kind: 'add', part: currentPart(exact[0], parts) }
  return hits === 1 && parts.length === 1 ? { kind: 'add', part: parts[0] } : { kind: 'choose' }
}
