import { createContext, useContext } from 'react'
import type { CatalogPartSearchItem } from '@/api/types'
import type { TaskLineDraft } from './task-line-draft'

export interface PartScan {
  id: number
  taskId: string
  text: string
  /** `unsaved`: found, but the line could not be saved. `locked`: found after the order was locked. */
  state: 'searching' | 'none' | 'choose' | 'failed' | 'unsaved' | 'locked'
  /** Its text stands in the entry field right now; the list leaves it out until the field lets it go. */
  inField: boolean
}

export interface LineAmounts {
  qty: number
  unitPrice: number
  internalCostRate?: number | null
}

/** What the entry row of a task does for the page while it is on screen. */
export interface EntryRow {
  /** Takes a text into the empty field; false while something stands there. */
  takeBack: (text: string) => boolean
  /** Focuses the quantity of a position that is picked but not added; false without one. */
  focusPicked: () => boolean
  added: (label: string, mergedId: string | null) => void
}

export interface LineEntries {
  scans: PartScan[]
  enqueue: (taskId: string, text: string, known?: CatalogPartSearchItem) => void
  retry: (scan: PartScan) => void
  /** The entry field shows this scan (or lets it go again). */
  setInField: (id: number, inField: boolean) => void
  drop: (id: number) => void
  /** False when the line could not be saved; null when the task takes none. */
  addLine: (taskId: string, draft: TaskLineDraft, amounts: LineAmounts) => Promise<boolean> | null
  attach: (taskId: string, row: EntryRow) => () => void
}

export const LineEntriesContext = createContext<LineEntries | null>(null)

export function useLineEntries(): LineEntries {
  const entries = useContext(LineEntriesContext)
  if (!entries) throw new Error('useLineEntries needs a LineEntriesProvider')
  return entries
}

export const needsUser = (scan: PartScan): boolean => scan.state !== 'searching'
