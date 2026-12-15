import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'

export type DemoAgentSession = components['schemas']['DemoAgentSessionResponseDto']

/** Short-lived ElevenLabs token plus ids of existing tenant records (the API key stays on the server). */
export async function createDemoAgentSession(): Promise<DemoAgentSession> {
  const response = await fetchWithAuth('/api/demo-agent/session', { method: 'POST' })
  if (!response.ok) {
    await throwHttpError(response)
  }
  return (await response.json()) as DemoAgentSession
}
