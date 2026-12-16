import { randomUUID } from 'node:crypto'
import { expect, request, test, type APIRequestContext } from '@playwright/test'
import { io, type Socket } from 'socket.io-client'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'

const CHECK_IN_ACKNOWLEDGEMENT_VERSION = 'check-in-signature-v1'
const SIGNATURE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAYAAACzzX7wAAAAE0lEQVR4nGP4//8/Az6MV5I6CgDY/F+hULVVhgAAAABJRU5ErkJggg=='

/** AUT-2718: advisor A completes the Annahme through the API, a second session receives the realtime event. */
async function completeCheckInAsAdvisorA(request: APIRequestContext, orderId: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` }
  const base = `/api/workshop/orders/${orderId}/check-in`

  const created = await request.post(base, { headers, data: { id: randomUUID() } })
  expect(created.ok(), await created.text()).toBeTruthy()
  const draft = (await created.json()) as { revision: number }

  const signatureId = randomUUID()
  const signature = Buffer.from(SIGNATURE_PNG_BASE64, 'base64')
  const upload = await request.post(`${base}/media`, {
    headers,
    multipart: {
      client_upload_id: signatureId,
      purpose: 'CHECK_IN_SIGNATURE',
      expected_revision: String(draft.revision),
      file: { name: 'signature.png', mimeType: 'image/png', buffer: signature },
    },
  })
  expect(upload.ok(), await upload.text()).toBeTruthy()

  const current = await request.get(base, { headers })
  const { revision } = (await current.json()) as { revision: number }
  const completed = await request.post(`${base}/complete`, {
    headers,
    data: {
      expected_revision: revision,
      signature_media_id: signatureId,
      signed_by_name: 'Signer Example',
      acknowledgement_version: CHECK_IN_ACKNOWLEDGEMENT_VERSION,
      acknowledgement_locale: 'de',
      acknowledged: true,
    },
  })
  expect(completed.ok(), await completed.text()).toBeTruthy()
}

type EntityUpdated = { type: string; action: string; entityId?: string; siteId?: string; [key: string]: unknown }

/** A second session: a real dashboard-realtime socket that records every `entity_updated` event. */
async function connectSession(token: string) {
  const events: EntityUpdated[] = []
  const socket: Socket = io(`http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/dashboard-realtime`, {
    path: '/api/socket.io',
    transports: ['websocket'],
    auth: { token },
    reconnection: false,
  })
  socket.on('entity_updated', (payload: EntityUpdated) => events.push(payload))
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', (error) => reject(error))
  })
  return { socket, events }
}

test.describe('Full-stack check-in realtime (AUT-2718)', () => {
  // The browser shell skips the realtime socket whenever it runs with the harness test token, so this flow
  // drives the second session as a real socket. The web refetch itself is covered by dashboard-entity-map.test.ts.
  test('a second session gets WORKSHOP_ORDER UPDATED with id and site only; a TECH session gets nothing', async () => {
    const fixture = loadE2eFullstackFixture()
    const advisorB = await connectSession(fixture.ownerAuthToken)
    const tech = await connectSession(fixture.mechanicAuthToken)
    const advisorA = await request.newContext({
      baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}`,
    })
    try {
      await completeCheckInAsAdvisorA(advisorA, fixture.workshopOrderId, fixture.ownerAuthToken)

      await expect.poll(() => advisorB.events.length, { timeout: 20_000 }).toBeGreaterThan(0)
      const checkInEvents = advisorB.events.filter(
        (event) => event.type === 'WORKSHOP_ORDER' && event.entityId === fixture.workshopOrderId,
      )
      expect(checkInEvents.length).toBeGreaterThan(0)
      for (const event of checkInEvents) {
        expect(event.action).toBe('UPDATED')
        expect(typeof event.siteId).toBe('string')
        expect(Object.keys(event).sort()).toEqual(['action', 'entityId', 'siteId', 'timestamp', 'type'])
        expect(JSON.stringify(event)).not.toContain('Signer Example')
      }
      // The TECH session is not an allowed recipient of this emit (no techRecipients).
      expect(tech.events.filter((event) => event.entityId === fixture.workshopOrderId)).toEqual([])
    } finally {
      advisorB.socket.close()
      tech.socket.close()
      await advisorA.dispose()
    }
  })
})
