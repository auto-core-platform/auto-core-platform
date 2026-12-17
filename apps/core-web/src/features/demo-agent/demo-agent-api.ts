import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'

export type DemoAgentSession = components['schemas']['DemoAgentSessionResponseDto']
export type DemoAgentDemoIds = components['schemas']['DemoAgentDemoIdsDto']

/** Short-lived ElevenLabs token plus ids of existing tenant records (the API key stays on the server). */
export async function createDemoAgentSession(): Promise<DemoAgentSession> {
  const response = await fetchWithAuth('/api/demo-agent/session', {
    method: 'POST',
  })
  if (!response.ok) {
    await throwHttpError(response)
  }
  return (await response.json()) as DemoAgentSession
}

/** Fresh ids of existing tenant records, without a new ElevenLabs token. */
export async function fetchDemoAgentIds(): Promise<DemoAgentDemoIds> {
  const response = await fetchWithAuth('/api/demo-agent/demo-ids')
  if (!response.ok) {
    await throwHttpError(response)
  }
  return (await response.json()) as DemoAgentDemoIds
}

type PickAvailability = components['schemas']['WorkshopPickAvailabilityResponseDto']
type StagingTotes = components['schemas']['WorkshopStagingTotesResponseDto']
type PickResult = components['schemas']['PickWorkshopPartsResponseDto']

export type DemoBackgroundPick = { toteCode: string | null; lineCount: number; shortageLineCount: number }

async function readJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithAuth(path, init)
  if (!response.ok) {
    await throwHttpError(response)
  }
  return (await response.json()) as T
}

/**
 * Picks every part line of a work order that is in stock into a free staging tote, as the pick drawer would.
 * Returns null when the order has no open part line.
 */
export async function pickOrderPartsInBackground(orderId: string): Promise<DemoBackgroundPick | null> {
  const base = `/api/workshop/orders/${encodeURIComponent(orderId)}`
  const [availability, totes] = await Promise.all([
    readJson<PickAvailability>(`${base}/pick-availability`),
    readJson<StagingTotes>(`${base}/staging-totes`),
  ])
  const items = availability.lines
    .map((line) => {
      const remaining = Number(line.remaining)
      const shortage = Math.max(0, Number(line.shortage) || 0)
      return { workshopTaskLineItemId: line.workshopTaskLineItemId, quantity: Math.max(0, remaining - shortage) }
    })
    .filter((item) => Number.isFinite(item.quantity) && item.quantity > 0)
  const shortageLineCount = availability.lines.filter((line) => Number(line.shortage) > 0).length
  if (!items.length) return availability.lines.length ? { toteCode: null, lineCount: 0, shortageLineCount } : null
  const tote =
    totes.totes.find((candidate) => candidate.id === totes.suggestedLocationId) ??
    totes.totes.find((candidate) => !candidate.occupiedByOrderNumber) ??
    totes.totes[0]
  const destinationLocationId = tote?.id ?? totes.suggestedLocationId
  await readJson<PickResult>(`${base}/pick-parts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ destinationLocationId, items }),
  })
  return { toteCode: tote?.code ?? null, lineCount: items.length, shortageLineCount }
}
