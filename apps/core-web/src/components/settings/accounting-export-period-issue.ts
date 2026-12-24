import { isAfterDateInput, todayInputValue } from '@/lib/date-utils'

export type ExportPeriodIssue = 'reversed' | 'notClosed'

/**
 * Why a filled export period cannot be used: end before start, or an end that is still in the future (the period
 * is not closed yet). Empty values are the "not filled" case, not an issue.
 */
export function exportPeriodIssue(dateFrom: string, dateTo: string, now: Date = new Date()): ExportPeriodIssue | null {
  if (dateFrom && dateTo && dateTo < dateFrom) return 'reversed'
  if (isAfterDateInput(dateTo, todayInputValue(now))) return 'notClosed'
  return null
}

export type GenerateBlockReason = 'period' | 'previewFirst' | 'profileSaving' | 'profileInvalid' | 'blocked'

/** First reason the "Create" button is disabled (period before preview before invalid profile input before profile save before blockers), or null. */
export function generateBlockReason(input: {
  periodIssue: ExportPeriodIssue | null
  hasPreview: boolean
  canGenerate: boolean
  profileSaveBlocking: boolean
  /** The profile shows a value that is not the stored one. */
  profileInvalid?: boolean
}): GenerateBlockReason | null {
  if (input.periodIssue) return 'period'
  if (!input.hasPreview) return 'previewFirst'
  if (input.profileInvalid) return 'profileInvalid'
  if (input.profileSaveBlocking) return 'profileSaving'
  return input.canGenerate ? null : 'blocked'
}
