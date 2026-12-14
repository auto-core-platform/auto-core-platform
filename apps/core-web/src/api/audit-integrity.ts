import { useQuery } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'

export type AuditIntegrity = components['schemas']['AuditIntegrityResponseDto']

export const auditIntegrityKey = ['audit-logs', 'integrity'] as const

/** Runs the tenant hash-chain check (AUT-2197); refreshed on every visit of the audit page. */
export function useAuditIntegrity() {
  return useQuery<AuditIntegrity>({
    queryKey: auditIntegrityKey,
    staleTime: 0,
    queryFn: () => fetchJsonWithAuth('/api/audit-logs/integrity', 'Failed to verify audit log integrity'),
  })
}
