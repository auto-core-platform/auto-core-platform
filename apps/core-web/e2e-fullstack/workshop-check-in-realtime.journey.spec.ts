import { randomUUID } from 'node:crypto'
import { expect, request, test, type APIRequestContext } from '@playwright/test'
import { io, type Socket } from 'socket.io-client'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'

const CHECK_IN_ACKNOWLEDGEMENT_VERSION = 'check-in-signature-v1'
const SIGNATURE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAYAAACzzX7wAAAAE0lEQVR4nGP4//8/Az6MV5I6CgDY/F+hULVVhgAAAABJRU5ErkJggg=='

/** AUT-2718: advisor A completes the Annahme through the API, a second session receives the realtime event. */
async function createCheckInDraft(request: APIRequestContext, orderId: string, token: string) {
  const created = await request.post(`/api/workshop/orders/${orderId}/check-in`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { id: randomUUID() },
  })
  expect(created.ok(), await created.text()).toBeTruthy()
  return (await created.json()) as { revision: number }
}

async function completeCheckInAsAdvisorA(
  request: APIRequestContext,
  orderId: string,
  token: string,
  existingDraft?: { revision: number },
) {
  const headers = { Authorization: `Bearer ${token}` }
  const base = `/api/workshop/orders/${orderId}/check-in`

  const draft = existingDraft ?? (await createCheckInDraft(request, orderId, token))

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

/** A fresh order per browser test: the seeded order's check-in is completed by the socket test. */
async function createFreshOrder(request: APIRequestContext, fixture: ReturnType<typeof loadE2eFullstackFixture>) {
  const headers = authHeaders(fixture)
  const stamp = Date.now().toString()
  const vehicle = await request.post('/api/vehicles', {
    headers,
    data: {
      customer_id: fixture.customerId,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      vin: `WVWE2E${stamp.slice(-11)}`,
      plate: `W-2718-${stamp.slice(-4)}`,
    },
  })
  expect(vehicle.ok(), await vehicle.text()).toBeTruthy()
  const { id: vehicleId } = (await vehicle.json()) as { id: string }
  const order = await request.post('/api/workshop/orders', {
    headers,
    data: { customerId: fixture.customerId, vehicleId, odometer: 120_000, fuelLevel: 40 },
  })
  expect(order.ok(), await order.text()).toBeTruthy()
  return ((await order.json()) as { id: string }).id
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
  test('a second session gets WORKSHOP_ORDER UPDATED with id and site only; a TECH session gets nothing', async () => {
    const fixture = loadE2eFullstackFixture()
    const advisorB = await connectSession(fixture.ownerAuthToken)
    const tech = await connectSession(fixture.mechanicAuthToken)
    const advisorA = await request.newContext({
      baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}`,
    })
    try {
      await completeCheckInAsAdvisorA(advisorA, fixture.workshopOrderId, fixture.ownerAuthToken)

      const forOrder = (events: EntityUpdated[]) =>
        events.filter((event) => event.type === 'WORKSHOP_ORDER' && event.entityId === fixture.workshopOrderId)
      await expect.poll(() => forOrder(advisorB.events).length, { timeout: 20_000 }).toBeGreaterThan(0)
      const checkInEvents = forOrder(advisorB.events)
      for (const event of checkInEvents) {
        expect(event.action).toBe('UPDATED')
        expect(typeof event.siteId).toBe('string')
        expect(Object.keys(event).sort()).toEqual(['action', 'entityId', 'siteId', 'timestamp', 'type'])
        expect(JSON.stringify(event)).not.toContain('Signer Example')
      }
      // The TECH session is not an allowed recipient of this emit (no techRecipients).
      // Settle window: a late TECH delivery must not slip past the negative check.
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      expect(tech.events.filter((event) => event.entityId === fixture.workshopOrderId)).toEqual([])
    } finally {
      advisorB.socket.close()
      tech.socket.close()
      await advisorA.dispose()
    }
  })

  for (const viewport of [
    { name: '375', width: 375, height: 800 },
    { name: '1280', width: 1280, height: 800 },
  ]) {
    test(`advisor B's open order drops the open check-in marker without reload at ${viewport.name} px`, async ({ browser }, testInfo) => {
      const fixture = loadE2eFullstackFixture()
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      const pageB = await context.newPage()
      const advisorA = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
      try {
        const orderId = await createFreshOrder(advisorA, fixture)
        const draft = await createCheckInDraft(advisorA, orderId, fixture.ownerAuthToken)
        // The tenant name in the shell is hidden at 375 px, so readiness is the open check-in itself.
        await pageB.goto(`/workshop/orders/${orderId}`)
        // In the intake the open check-in is the main action of the order.
        const marker = pageB.getByTestId('workshop-order-check-in-link')
        await expect(marker).toBeVisible()
        await pageB.evaluate(() => {
          ;(window as unknown as { __checkInNoReload?: boolean }).__checkInNoReload = true
        })

        await completeCheckInAsAdvisorA(advisorA, orderId, fixture.ownerAuthToken, draft)

        await expect(marker).toHaveCount(0, { timeout: 20_000 })
        // The page was never reloaded: the in-page flag set before completion is still there.
        expect(await pageB.evaluate(() => (window as unknown as { __checkInNoReload?: boolean }).__checkInNoReload)).toBe(true)
        await testInfo.attach(`check-in-completed-without-reload-de-${viewport.name}`, {
          body: await pageB.screenshot(),
          contentType: 'image/png',
        })
      } finally {
        await advisorA.dispose()
        await context.close()
      }
    })
  }
})
