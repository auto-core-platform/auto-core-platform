import { useSyncExternalStore } from 'react'

import type { PaletteContextActionSection } from '@/components/global-search/global-search-context-actions'

// One section per key. The list with `bulkActions` on screen owns the default key; a page that mounts a second
// publisher gives each its own key, so they do not overwrite each other (AUT-4079).
const byKey = new Map<string, PaletteContextActionSection>()
let sections: PaletteContextActionSection[] = []
const listeners = new Set<() => void>()

/** The registry actions for the rows selected in the list on screen, for Cmd+K (ADR-0036: palette and buttons share one registry). */
export function publishSelectionPaletteSection(next: PaletteContextActionSection | null, key = 'list'): void {
  if (next) byKey.set(key, next)
  else byKey.delete(key)
  sections = [...byKey.values()]
  for (const listener of listeners) listener()
}

/** The first published section; for lists with a single publisher. */
export function getSelectionPaletteSection(): PaletteContextActionSection | null {
  return sections[0] ?? null
}

export function getSelectionPaletteSections(): PaletteContextActionSection[] {
  return sections
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSelectionPaletteSections(): PaletteContextActionSection[] {
  return useSyncExternalStore(subscribe, getSelectionPaletteSections, getSelectionPaletteSections)
}
