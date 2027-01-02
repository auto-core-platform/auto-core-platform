import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { EXPORT_REQUEST_TIMEOUT_MS } from '@/api/request-timeout'
import type { components } from './generated/openapi'
import { fetchJsonWithAuth, throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import { i18n } from '@/lib/i18n'

export type CustomFieldEntity = components['schemas']['CustomFieldEntity']
export type CustomFieldType = components['schemas']['CustomFieldType']
export type CustomFieldDefinition = components['schemas']['CustomFieldDefinitionResponseDto']
export type CreateCustomFieldDefinitionPayload = components['schemas']['CreateCustomFieldDefinitionDto']
export type UpdateCustomFieldDefinitionPayload = components['schemas']['UpdateCustomFieldDefinitionDto']
export type ReorderCustomFieldDefinitionsPayload = components['schemas']['ReorderCustomFieldDefinitionsDto']
export type CustomFieldUsage = components['schemas']['CustomFieldUsageResponseDto']
export type CustomFieldOptionReplacement = components['schemas']['CustomFieldOptionReplacementDto']

export const customFieldKeys = {
  all: ['custom-fields'] as const,
  definitions: (entity?: CustomFieldEntity, includeArchived = false) =>
    [...customFieldKeys.all, 'definitions', entity ?? 'ALL', includeArchived] as const,
  usage: (id: string | undefined) => [...customFieldKeys.all, 'usage', id] as const,
}

export function useCustomFieldDefinitions(
  entity?: CustomFieldEntity,
  options?: { includeArchived?: boolean; enabled?: boolean },
) {
  const includeArchived = options?.includeArchived ?? false
  const enabled = options?.enabled ?? true
  return useQuery<CustomFieldDefinition[]>({
    queryKey: customFieldKeys.definitions(entity, includeArchived),
    enabled,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams()
      if (entity) params.set('entity', entity)
      if (includeArchived) params.set('includeArchived', 'true')
      const qs = params.toString()
      return fetchJsonWithAuth<CustomFieldDefinition[]>(
        `/api/custom-fields/definitions${qs ? `?${qs}` : ''}`,
        i18n.t('settings:customFields.loadFailed'),
        { signal },
      )
    },
  })
}

export function fetchCustomFieldUsage(id: string, signal?: AbortSignal) {
  return fetchJsonWithAuth<CustomFieldUsage>(
    `/api/custom-fields/definitions/${id}/usage`,
    i18n.t('settings:customFields.removal.countFailed'),
    { signal },
  )
}

/** Always read fresh: the count is shown right before a destructive change. */
export function useCustomFieldUsage(id: string | undefined) {
  return useQuery<CustomFieldUsage>({
    queryKey: customFieldKeys.usage(id),
    enabled: id !== undefined,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => fetchCustomFieldUsage(id as string, signal),
  })
}

export function useCreateCustomFieldDefinition() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['custom-field', 'create'],
    mutationFn: (payload: CreateCustomFieldDefinitionPayload) =>
      fetchJsonWithAuth<CustomFieldDefinition>(
        '/api/custom-fields/definitions',
        i18n.t('settings:customFields.saveFailed'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: customFieldKeys.all })
    },
  })
}

export function useUpdateCustomFieldDefinition() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['custom-field', 'update'],
    mutationFn: ({
      id,
      data,
    }: {
      id: string
      data: UpdateCustomFieldDefinitionPayload
    }) =>
      fetchJsonWithAuth<CustomFieldDefinition>(
        `/api/custom-fields/definitions/${id}`,
        i18n.t('settings:customFields.saveFailed'),
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
      ),
    // Awaited, also after a failure: the next change must be based on the current version.
    onSettled: () => queryClient.invalidateQueries({ queryKey: customFieldKeys.all }),
  })
}

export function useReorderCustomFieldDefinitions() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['custom-field', 'reorder'],
    mutationFn: (payload: ReorderCustomFieldDefinitionsPayload) =>
      fetchJsonWithAuth<CustomFieldDefinition[]>(
        '/api/custom-fields/definitions/reorder',
        i18n.t('settings:customFields.saveFailed'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: customFieldKeys.all })
    },
  })
}

export async function downloadCustomFieldsCatalogueCsv(): Promise<Blob> {
  const response = await fetchWithAuth('/api/custom-fields/definitions/export', {
    headers: { Accept: 'text/csv' },
    timeoutMs: EXPORT_REQUEST_TIMEOUT_MS,
  })
  if (!response.ok) {
    return throwApiResponseError(
      response,
      i18n.t('settings:customFields.exportFailed'),
    )
  }
  return response.blob()
}
