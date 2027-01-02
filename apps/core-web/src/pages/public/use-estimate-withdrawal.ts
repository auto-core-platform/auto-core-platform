import { useCallback, useEffect, useState } from 'react'
import {
  PublicEstimateApprovalError,
  fetchPublicEstimateWithdrawal,
  submitPublicEstimateWithdrawal,
  type PublicWithdrawal,
} from '@/api/public-estimate-approvals'

export type WithdrawalFailure = 'ended' | 'rateLimited' | 'failed' | 'unknown'

type Loaded = { kind: 'loading' } | { kind: 'unreadable' } | { kind: 'read'; withdrawal: PublicWithdrawal | null }

const isNotFound = (error: unknown) => error instanceof PublicEstimateApprovalError && error.status === 404

/** An unknown link has nothing to withdraw from; any other failure leaves the question open. */
async function readStatus(token: string, signal?: AbortSignal): Promise<Loaded> {
  try {
    return {
      kind: 'read',
      withdrawal: await fetchPublicEstimateWithdrawal(token, signal),
    }
  } catch (error: unknown) {
    return isNotFound(error) ? { kind: 'read', withdrawal: null } : { kind: 'unreadable' }
  }
}

function failureOf(error: unknown): WithdrawalFailure {
  const status = error instanceof PublicEstimateApprovalError ? error.status : 0
  if (status === 410) return 'ended'
  if (status === 429) return 'rateLimited'
  return 'failed'
}

/**
 * The withdrawal behind a link (AUT-4239). A failed call does not say whether it was stored, so the status is read
 * again before anything is reported.
 */
export function useEstimateWithdrawal(token: string) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const [submitting, setSubmitting] = useState(false)
  const [failure, setFailure] = useState<WithdrawalFailure | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const next = await readStatus(token, signal)
      if (!signal?.aborted) setLoaded(next)
    },
    [token],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const recover = async (error: unknown) => {
    const next = await readStatus(token)
    if (next.kind !== 'read') return setFailure('unknown')
    setLoaded(next)
    const reason = failureOf(error)
    // After the period the link shows no order any more, but a confirmation that came too late must say so.
    const open = next.withdrawal && !next.withdrawal.withdrawn_at
    if (open || (!next.withdrawal && reason === 'ended')) setFailure(reason)
  }

  const withdraw = async () => {
    setFailure(null)
    setSubmitting(true)
    try {
      setLoaded({
        kind: 'read',
        withdrawal: await submitPublicEstimateWithdrawal(token),
      })
    } catch (error: unknown) {
      await recover(error)
    } finally {
      setSubmitting(false)
    }
  }

  return {
    withdrawal: loaded.kind === 'read' ? loaded.withdrawal : null,
    unreadable: loaded.kind === 'unreadable',
    reload: () => void load(),
    withdraw: () => void withdraw(),
    submitting,
    failure,
  }
}

export type EstimateWithdrawalState = ReturnType<typeof useEstimateWithdrawal>
