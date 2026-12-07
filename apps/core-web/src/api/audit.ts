import { fetchJsonWithAuth } from "./api-error";
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { components } from './generated/openapi'

export type AuditLog = components['schemas']['AuditLogResponseDto']
export type AuditLogListResponse = components['schemas']['AuditLogListResponseDto']

export type ListAuditLogsOptions = {
  page?: number
  limit?: number
  entityType?: string
  entityId?: string
  action?: 'CREATE' | 'UPDATE' | 'DELETE'
  actorUserId?: string
  search?: string
  startDate?: string
  endDate?: string
  sortField?: 'occurredAt' | 'action' | 'entityType' | 'entityId'
  sortDirection?: 'asc' | 'desc'
}

export const auditLogKeys = {
  all: ['audit-logs'] as const,
  lists: () => [...auditLogKeys.all, 'list'] as const,
  list: (options?: ListAuditLogsOptions) => [...auditLogKeys.lists(), options] as const,
}

export function useAuditLogs(options?: ListAuditLogsOptions) {
  return useQuery<AuditLogListResponse>({
    placeholderData: keepPreviousData,
    queryKey: auditLogKeys.list(options),
    queryFn: async () => {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(options ?? {})) {
        if (value !== undefined && value !== '') params.append(key, String(value))
      }

      const query = params.toString()
      return fetchJsonWithAuth(
        query ? `/api/audit-logs?${query}` : "/api/audit-logs",
        "Failed to fetch audit logs",
      );
    },
  });
}
