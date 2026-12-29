import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@/lib/i18n'
import { PublicEstimateApprovalError, submitPublicEstimateDecision } from '@/api/public-estimate-approvals'
import type { PublicEstimateDecisionResult, PublicEstimateView } from '@/api/public-estimate-approvals'
import { DecisionOutcomeUnknownError, mayHaveArrived, recoverFailedDecision } from './public-estimate-recovery'

const REMOTE_ONLY_CODE = 'ESTIMATE_ORDER_REMOTE_ONLY'

export type DecisionBody = Parameters<typeof submitPublicEstimateDecision>[1]

/** What a refused decision means for the page. */
export function decisionFailure(error: unknown): 'remoteOnly' | 'incomplete' | 'status' | 'unknown' {
  if (!(error instanceof PublicEstimateApprovalError)) return 'unknown'
  if (error.code === REMOTE_ONLY_CODE) return 'remoteOnly'
  if (mayHaveArrived(error)) return 'unknown'
  return error.status === 422 ? 'incomplete' : 'status'
}

export function useEstimateDecision({
  token,
  describeStatus,
  onDecided,
  onTerminalError,
  onRecorded,
  onRefused,
}: {
  token: string
  describeStatus: (error: unknown) => string
  onDecided: (result: PublicEstimateDecisionResult) => void
  onTerminalError: (error: unknown) => void
  /** A failed call turned out to have an answer on record; `attempted` is what was just tapped. */
  onRecorded: (view: PublicEstimateView, attempted: DecisionBody['decision']) => void
  /** The form stays; a pending decline confirmation is closed. */
  onRefused: () => void
}) {
  const { t } = useTranslation('workshop')
  const [submitting, setSubmitting] = useState(false)
  const [refusedRemote, setRefusedRemote] = useState(false)
  // The failed call is kept, not its text, so the message follows a language switch.
  const [failed, setFailed] = useState<{ cause: unknown } | null>(null)

  const messageFor = (cause: unknown) => {
    if (cause instanceof DecisionOutcomeUnknownError) return t('publicEstimateApproval.noConnection')
    const failure = decisionFailure(cause)
    // AUT-3886: a refusal of the chosen tasks says what is wrong with them.
    if (failure !== 'unknown' && cause instanceof PublicEstimateApprovalError && /^ESTIMATE_(TASK|SELECTION)_/.test(cause.code ?? '')) {
      return i18n.t(`workshop:publicEstimateApproval.errors.codes.${cause.code}`, { defaultValue: describeStatus(cause) })
    }
    if (failure === 'incomplete') return t('publicEstimateApproval.validation422')
    if (failure === 'status') return describeStatus(cause)
    return t('publicEstimateApproval.submitFailed')
  }

  /** The server said "not online": nothing was stored, so the link is not read again. */
  const showFailure = async (submitError: unknown, attempted: DecisionBody['decision']) => {
    if (decisionFailure(submitError) === 'remoteOnly') {
      onRefused()
      return setRefusedRemote(true)
    }
    const outcome = await recoverFailedDecision(token, submitError)
    if (outcome.kind === 'recorded') return onRecorded(outcome.view, attempted)
    if (outcome.kind === 'terminal') return onTerminalError(outcome.error)
    onRefused()
    setFailed({ cause: outcome.error })
  }

  const submit = async (body: DecisionBody) => {
    setFailed(null)
    setSubmitting(true)
    try {
      onDecided(await submitPublicEstimateDecision(token, body))
    } catch (submitError: unknown) {
      await showFailure(submitError, body.decision)
    } finally {
      setSubmitting(false)
    }
  }

  return { submit, submitting, error: failed ? messageFor(failed.cause) : null, refusedRemote }
}
