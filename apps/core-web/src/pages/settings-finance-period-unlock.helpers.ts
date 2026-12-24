import { addDays, endOfMonth, format, parseISO, subDays, subMonths } from 'date-fns'

import { formatIsoDatePartsLocalized } from '@/lib/format'

const ISO = 'yyyy-MM-dd'

/** Suggested new date: the end of the month before the locked one, so exactly one month reopens. */
export function defaultNewLockDate(currentLockDate: string): string {
  return format(endOfMonth(subMonths(parseISO(currentLockDate), 1)), ISO)
}

/** Latest date that still reopens something. */
export function latestNewLockDate(currentLockDate: string): string {
  return format(subDays(parseISO(currentLockDate), 1), ISO)
}

function monthName(isoDate: string, language: string): string {
  return formatIsoDatePartsLocalized(isoDate, language, { month: 'long', year: 'numeric' })
}

/** "Oktober 2026 – November 2026": the months with at least one day that opens again. */
export function reopenedMonths(currentLockDate: string, newLockDate: string, language: string): string {
  const first = monthName(format(addDays(parseISO(newLockDate), 1), ISO), language)
  const last = monthName(currentLockDate, language)
  return first === last ? last : `${first} – ${last}`
}

export function lastLockedMonth(currentLockDate: string, language: string): string {
  return monthName(currentLockDate, language)
}

export type UnlockDraft = { newLockDate: string; removeLock: boolean; reason: string }

export function isEarlierDate(draft: UnlockDraft, currentLockDate: string): boolean {
  return draft.removeLock || (draft.newLockDate !== '' && draft.newLockDate < currentLockDate)
}

/** Why "Entsperren" is disabled, as a key below `finance.unlock`; null when it is enabled. */
export function unlockBlockedKey(
  draft: UnlockDraft,
  currentLockDate: string,
  exportCheck: 'checking' | 'failed' | 'done',
): 'needDate' | 'needReason' | 'needCheck' | 'loading' | null {
  if (!isEarlierDate(draft, currentLockDate)) return 'needDate'
  if (draft.reason.trim() === '') return 'needReason'
  if (exportCheck === 'failed') return 'needCheck'
  return exportCheck === 'checking' ? 'loading' : null
}
