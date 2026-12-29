import { PublicEstimateApprovalError, fetchPublicEstimate } from '@/api/public-estimate-approvals'
import type { PublicEstimateView } from '@/api/public-estimate-approvals'

/** After these statuses the link can no longer be used for an answer. */
const TERMINAL_STATUSES = new Set([404, 409, 410])

/** The server could not be asked what became of the answer; it may have arrived. */
export class DecisionOutcomeUnknownError extends Error {}

export type FailedDecisionOutcome =
  /** The link holds an answer. */
  | { kind: 'recorded'; view: PublicEstimateView }
  /** The link cannot be used any more; only the message remains. */
  | { kind: 'terminal'; error: unknown }
  /** Nothing is recorded; the form stays and shows the error. */
  | { kind: 'form'; error: unknown }

/** Work on a declined task has started (409): the customer can tick it again, so that one is not terminal. */
export const isTerminal = (error: unknown) =>
  error instanceof PublicEstimateApprovalError &&
  error.code !== 'ESTIMATE_TASK_ALREADY_STARTED' &&
  TERMINAL_STATUSES.has(error.status)

/** No answer from the server (lost response, offline) or a server error: the decision may be stored all the same. */
export function mayHaveArrived(error: unknown): boolean {
  return !(error instanceof PublicEstimateApprovalError) || error.status === 0 || error.status >= 500
}

/**
 * A failed decision does not say whether it was stored (AUT-3899): the response may be lost, or an earlier try
 * may already have used the link. Reads the link again and reports what the server holds.
 */
export async function recoverFailedDecision(token: string, error: unknown): Promise<FailedDecisionOutcome> {
  if (!mayHaveArrived(error) && !isTerminal(error)) return { kind: 'form', error }
  try {
    const view = await fetchPublicEstimate(token)
    if (view.decision) return { kind: 'recorded', view }
    return isTerminal(error) ? { kind: 'terminal', error } : { kind: 'form', error }
  } catch (readError: unknown) {
    if (isTerminal(error)) return { kind: 'terminal', error }
    if (isTerminal(readError)) return { kind: 'terminal', error: readError }
    return { kind: 'form', error: new DecisionOutcomeUnknownError() }
  }
}
