import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { IntegrationTestStatus } from './useCatalogProviderSettings'

export type VoiceTranslationSettings = {
  id: string
  targetLanguageCode: string
  googleProjectId?: string | null
  googleLocation: string
  hasGoogleCredential: boolean
  updatedAt: string
}

export type UpdateVoiceTranslationSettingsPayload = {
  targetLanguageCode?: string
  googleProjectId?: string | null
  googleLocation?: string
  googleServiceAccountJson?: string | null
}

export const voiceTranslationKeys = {
  all: ['voice-translation'] as const,
  settings: () => [...voiceTranslationKeys.all, 'settings'] as const,
}

export function useVoiceTranslationSettings() {
  return useQuery<VoiceTranslationSettings>({
    queryKey: voiceTranslationKeys.settings(),
    queryFn: async () => {
      const response = await fetchWithAuth('/api/voice-translation/settings')
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json()
    },
  })
}

export function useUpdateVoiceTranslationSettings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateVoiceTranslationSettingsPayload) => {
      const response = await fetchWithAuth('/api/voice-translation/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<VoiceTranslationSettings>
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: voiceTranslationKeys.settings() })
    },
  })
}

export type VoiceTranslationTestResult = {
  status: IntegrationTestStatus
  code: string
  checkedAt: string
}

export function useTestVoiceTranslationConnection() {
  return useMutation({
    mutationKey: ['voice-translation', 'test-connection'],
    mutationFn: async () => {
      const response = await fetchWithAuth('/api/voice-translation/settings/test-connection', {
        method: 'POST',
      })
      if (!response.ok) {
        await throwHttpError(response)
      }
      return response.json() as Promise<VoiceTranslationTestResult>
    },
  })
}
