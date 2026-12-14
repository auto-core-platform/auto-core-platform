import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type AuditIntegrity = components['schemas']['AuditIntegrityResponseDto']

export const auditIntegrityKey = ['audit-logs', 'integrity'] as const

const STALE_AFTER_MS = 60 * 60 * 1000

/**
 * Stored result of the last integrity check (AUT-2197). The page only reads it; when no check ran yet or the last
 * one is older than an hour, the incremental check is triggered once per visit.
 */
function useRunAuditIntegrityCheck() {
  const queryClient = useQueryClient()
  return useMutation<AuditIntegrity>({
    mutationKey: ['audit-logs', 'integrity', 'check'],
    mutationFn: () =>
      fetchJsonWithAuth('/api/audit-logs/integrity/check', 'Failed to verify audit log integrity', { method: 'POST' }),
    onSuccess: (result) => queryClient.setQueryData(auditIntegrityKey, result),
  })
}

export function useAuditIntegrity() {
  const query = useQuery<AuditIntegrity>({
    queryKey: auditIntegrityKey,
    staleTime: 60_000,
    queryFn: () => fetchJsonWithAuth('/api/audit-logs/integrity', 'Failed to read audit log integrity'),
  })
  const run = useRunAuditIntegrityCheck()
  const { mutate } = run
  const triggered = React.useRef(false)
  const stored = query.data
  React.useEffect(() => {
    if (!stored || triggered.current) return
    const checkedAt = stored.checkedAt ? Date.parse(stored.checkedAt) : null
    if (checkedAt === null || Date.now() - checkedAt > STALE_AFTER_MS) {
      triggered.current = true
      mutate()
    }
  }, [stored, mutate])

  return {
    data: stored,
    isLoading: query.isLoading || run.isPending,
    // A failed background run keeps showing a stored result, but never leaves "unchecked" looking like progress.
    isError: query.isError || (run.isError && !stored?.checkedAt),
  }
}
