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
  /** Request fields; empty values are left out. */
  fields: { note?: string; follow_up_on?: string }
}

/** Note and follow-up day of the contact dialog. */
export function useFollowUpDraft(): FollowUpDraft {
  const [note, setNote] = useState('')
  const [followUpOn, setFollowUpOn] = useState('')
  return {
    note,
    setNote,
    followUpOn,
    setFollowUpOn,
    fields: { note: note.trim() || undefined, follow_up_on: followUpOn || undefined },
  }
}
