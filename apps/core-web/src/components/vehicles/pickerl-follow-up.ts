import { useState } from 'react'
import { viennaToday } from '@/lib/remaining-days'

const DAY_MS = 86_400_000

/** Vienna calendar day `days` after today (`YYYY-MM-DD`); follow-ups are Vienna calendar dates (AUT-1813). */
export function followUpInDays(days: number, now: Date = new Date()): string {
  const [year, month, day] = viennaToday(now).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10)
}

export const PICKERL_NOTE_MAX_LENGTH = 500

export type FollowUpDraft = {
  note: string
  setNote: (value: string) => void
  followUpOn: string
  setFollowUpOn: (iso: string) => void
  /** Earliest selectable day: today, or the open follow-up if it is overdue. */
  minFollowUpOn: string
  /** Request fields; empty values are left out. */
  fields: { note?: string; follow_up_on?: string | null }
}

/** An untouched follow-up is left out (the server keeps it), a cleared one is sent as `null`. */
function followUpField(touched: string | null, open: string): string | null | undefined {
  if (touched === null || touched === open) return undefined
  return touched || (open ? null : undefined)
}

/** Note and follow-up day of the contact dialog; the open follow-up is prefilled (AUT-3671). */
export function useFollowUpDraft(history?: { open_follow_up_on: string | null }): FollowUpDraft {
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState<string | null>(null)
  const open = history?.open_follow_up_on ?? ''
  const today = followUpInDays(0)
  return {
    note,
    setNote,
    followUpOn: touched ?? open,
    // Clearing before the open follow-up has loaded is no removal of it.
    setFollowUpOn: (iso) => setTouched(iso || (history ? iso : null)),
    minFollowUpOn: open && open < today ? open : today,
    fields: { note: note.trim() || undefined, follow_up_on: followUpField(touched, open) },
  }
}
