import { todayInputValue } from '@/lib/date-utils'

/** The day to send with a reversal: nothing for today, so the server books its own today (AUT-4612). */
export function chosenReversalDate(value: string): string | undefined {
  return value && value !== todayInputValue() ? value : undefined
}
