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

const includesAll = (text: string, words: string[]) => words.every((word) => text.toLowerCase().includes(word))

/** True when every whitespace-separated word of the query appears in the action's text, in any order. */
function matchesQuickAction(item: QuickAction, words: string[]): boolean {
  return includesAll([item.label, item.description, item.keywords ?? ''].join(' '), words)
}

/** Actions whose label and keywords cover the query rank before those that need the description. */
function rankByLabelMatch(items: QuickAction[], words: string[]): QuickAction[] {
  const labelMatches = items.filter((item) => includesAll(`${item.label} ${item.keywords ?? ''}`, words))
  return [...labelMatches, ...items.filter((item) => !labelMatches.includes(item))]
}

/**
 * Keeps the actions whose label, description or keywords contain every word of the query (word
 * order does not matter), label/keyword matches first, dropping sections that end up empty. An empty query
 * returns every section.
 */
export function filterQuickActionSections(
  sections: QuickActionSection[],
  query: string,
): QuickActionSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return sections

  return sections
    .map((section) => ({ ...section, items: rankByLabelMatch(section.items.filter((item) => matchesQuickAction(item, words)), words) }))
    .filter((section) => section.items.length > 0)
}
