import type { QueryClient } from '@tanstack/react-query'
import type { FollowUpEntry } from './follow-up'
import { workshopEstimateKeys } from './workshop-estimates'

type Row = Record<string, unknown>

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Sets `follow_up` on the row of this version in a list cache (`{ data }` page or the pages of an infinite list). */
function withFollowUp(cache: unknown, versionId: string, entry: FollowUpEntry): unknown {
  if (!isRow(cache)) return cache
  if (Array.isArray(cache.data)) {
    return {
      ...cache,
      data: cache.data.map((row) => (isRow(row) && row.version_id === versionId ? { ...row, follow_up: entry } : row)),
    }
  }
  if (Array.isArray(cache.pages)) {
    return {
      ...cache,
      pages: cache.pages.map((page) => withFollowUp(page, versionId, entry)),
    }
  }
  return cache
}

/**
 * Shows a saved follow-up entry in every cached estimates list at once. The lists are keyed by `version_id`, and
 * infinite lists never refetch on their own (ADR-0035), so without this the saved stand would not show.
 */
export function applyFollowUpToEstimateLists(queryClient: QueryClient, versionId: string, entry: FollowUpEntry): void {
  for (const [key, cache] of queryClient.getQueriesData({
    queryKey: workshopEstimateKeys.lists(),
  })) {
    queryClient.setQueryData(key, withFollowUp(cache, versionId, entry))
  }
}

/** Marks every cached row of this customer as blocked for follow-up calls (AUT-2539), like the API now reports it. */
function withCallsBlocked(cache: unknown, customerId: string): unknown {
  if (!isRow(cache)) return cache
  if (Array.isArray(cache.data)) {
    return {
      ...cache,
      data: cache.data.map((row) =>
        isRow(row) && row.customer_id === customerId
          ? { ...row, phone_contact: 'BLOCKED', phone_consent_allowed: false, follow_up_call_block_reason: 'CONTACT_BLOCKED' }
          : row,
      ),
    }
  }
  if (Array.isArray(cache.pages)) {
    return { ...cache, pages: cache.pages.map((page) => withCallsBlocked(page, customerId)) }
  }
  return cache
}

export function applyCallsBlockedToEstimateLists(queryClient: QueryClient, customerId: string): void {
  for (const [key, cache] of queryClient.getQueriesData({ queryKey: workshopEstimateKeys.lists() })) {
    queryClient.setQueryData(key, withCallsBlocked(cache, customerId))
  }
}
