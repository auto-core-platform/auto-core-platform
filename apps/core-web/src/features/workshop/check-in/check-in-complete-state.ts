import type { TFunction } from 'i18next'
import { checkInCompleteBlocker } from './check-in-complete-blocker'
import { checkInCompleteReasonText } from './check-in-complete-reason'

/** Whether "Annahme abschließen" is blocked, and the visible reason line for a user-fixable blocker. */
export function checkInCompleteState(t: TFunction<'workshop'>, input: Parameters<typeof checkInCompleteBlocker>[0]) {
  const blocker = checkInCompleteBlocker(input)
  return { blocked: blocker !== null, reason: checkInCompleteReasonText(t, blocker) }
}
