import type { CatalogSearchSession } from './catalog-source-copy'

/** What the work order header may point to. Language-free: the component maps the kind to a text and a link. */
export type HeaderHint = { kind: 'CATALOG_BLOCKING' } | { kind: 'ONLINE_REQUEST' }

/**
 * Fixed priority of the header hint, highest first (AUT-2721). The header shows at most one of these; every hint also
 * stays at its home place: catalog banners on top of the repair tasks, the online request and the open check-in in the
 * "Auftragsinfo" card, the loaner in the facts bar.
 */
export const HEADER_HINT_PRIORITY: readonly HeaderHint['kind'][] = ['CATALOG_BLOCKING', 'ONLINE_REQUEST']

export interface HeaderHintInput {
  catalogSearchSession?: CatalogSearchSession | null
  /** The order came from an accepted online booking request. */
  hasOnlineRequest: boolean
}

/** The parts or labor search fell back because the original-parts catalog failed: the search result is not complete. */
function hasBlockingCatalogProblem(session: CatalogSearchSession | null | undefined): boolean {
  return session?.parts?.fallbackReason === 'ERROR' || session?.labor?.fallbackReason === 'ERROR'
}

/** The one hint with the highest priority that applies, or null. */
export function deriveHeaderHint({ catalogSearchSession, hasOnlineRequest }: HeaderHintInput): HeaderHint | null {
  const applies: Record<HeaderHint['kind'], boolean> = {
    CATALOG_BLOCKING: hasBlockingCatalogProblem(catalogSearchSession),
    ONLINE_REQUEST: hasOnlineRequest,
  }
  const kind = HEADER_HINT_PRIORITY.find((candidate) => applies[candidate])
  return kind ? { kind } : null
}
