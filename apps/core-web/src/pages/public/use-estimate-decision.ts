import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PublicEstimateApprovalError, submitPublicEstimateDecision } from '@/api/public-estimate-approvals'
import type { PublicEstimateDecisionResult } from '@/api/public-estimate-approvals'

const REMOTE_ONLY_CODE = 'ESTIMATE_ORDER_REMOTE_ONLY'
/** After these statuses the link can no longer be used, so the page shows only the message. */
const TERMINAL_STATUSES = new Set([404, 409, 410])

export type DecisionBody = Parameters<typeof submitPublicEstimateDecision>[1]

/** What a refused decision means for the page. */
export function decisionFailure(error: unknown): 'remoteOnly' | 'terminal' | 'incomplete' | 'status' | 'unknown' {
  if (!(error instanceof PublicEstimateApprovalError)) return 'unknown'
  if (error.code === REMOTE_ONLY_CODE) return 'remoteOnly'
  if (TERMINAL_STATUSES.has(error.status)) return 'terminal'
  return error.status === 422 ? 'incomplete' : 'status'
}

export function useEstimateDecision({
  token,
  describeStatus,
  onDecided,
  onTerminalError,
  onRefused,
}: {
  token: string
  describeStatus: (error: unknown) => string
  onDecided: (result: PublicEstimateDecisionResult) => void
  onTerminalError: (error: unknown) => void
  /** The form stays; a pending decline confirmation is closed. */
  onRefused: () => void
}) {
  const { t } = useTranslation('workshop')
  const [submitting, setSubmitting] = useState(false)
  const [refusedRemote, setRefusedRemote] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const showFailure = (submitError: unknown) => {
    const failure = decisionFailure(submitError)
    if (failure === 'terminal') return onTerminalError(submitError)
    onRefused()
    if (failure === 'remoteOnly') return setRefusedRemote(true)
    const messages = {
      incomplete: () => t('publicEstimateApproval.validation422'),
      status: () => describeStatus(submitError),
      unknown: () => t('publicEstimateApproval.submitFailed'),
    }
    setError(messages[failure]())
  }

  const submit = async (body: DecisionBody) => {
    setError(null)
    setSubmitting(true)
    try {
      onDecided(await submitPublicEstimateDecision(token, body))
    } catch (submitError: unknown) {
      showFailure(submitError)
    } finally {
      setSubmitting(false)
    }
  }

  return { submit, submitting, error, refusedRemote }
}
