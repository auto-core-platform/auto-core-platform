import { getErrorCode, getErrorStatus } from '@/lib/error-utils'

/** Answered before the server looks for the stored result, so they say nothing about an earlier request. */
const BEFORE_STORED_CHECK = [401, 403, 429]

/**
 * Whether a request with an idempotency key may be booked although it failed. The server looks for the key before every
 * business rule, so any other refusal proves that nothing is booked under it. `concurrentCode` proves nothing: it also
 * stands for a lost database connection, which can hide a commit.
 */
export function isUnclearAnswer(error: unknown, wasUnclear: boolean, concurrentCode: string): boolean {
  const status = getErrorStatus(error)
  if (status === null || status === 408 || status >= 500) return true
  if (getErrorCode(error) === concurrentCode) return true
  return wasUnclear && BEFORE_STORED_CHECK.includes(status)
}
