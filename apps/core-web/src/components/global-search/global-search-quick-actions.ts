import type { LucideIcon } from 'lucide-react'
import type { Access } from '@/access/access'

export type QuickAction = {
  href: string
  icon: LucideIcon
  label: string
  description: string
  /** Extra search terms (field names, synonyms) that match the query but are not shown. */
  keywords?: string
  /** Permission gate shared by the palette and the phone "Create" sheet. Absent means every member. */
  isAllowed?: (access: Access | null | undefined) => boolean
}

export type QuickActionSection = {
  heading: string
  items: QuickAction[]
}

/**
 * Keeps the actions whose label or description contain the query, dropping sections that end up
 * empty. An empty query returns every section.
 */
export function filterQuickActionSections(
  sections: QuickActionSection[],
  query: string,
): QuickActionSection[] {
  if (!query) return sections

  const lower = query.toLowerCase()
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) =>
        [item.label, item.description, item.keywords ?? ''].some((text) => text.toLowerCase().includes(lower)),
      ),
    }))
    .filter((section) => section.items.length > 0)
}
