import { expect, request, type APIResponse, type Browser, type TestInfo } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { useApiBearerToken as applyApiBearerToken } from './harness.ts'
import { authHeaders } from './workshop-checkout-invoice.flow.support.ts'
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

export const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '834', width: 834, height: 1112 },
]

export async function ok<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()} ${await response.text()}`).toBeTruthy()
  return (await response.json()) as T
}

/**
 * The mechanic's tablet (a browser page on the queue, never reloaded by the test) and the office (a second session
 * through the API). The tablet's socket authenticates as TECH, so it gets exactly what the server sends this mechanic.
 */
export async function openTabletAndOffice(browser: Browser, testInfo: TestInfo, viewport: (typeof VIEWPORTS)[number]) {
  const fixture = loadE2eFullstackFixture()
  const headers = authHeaders(fixture)
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
  const tablet = await context.newPage()
  const office = await request.newContext({ baseURL: `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}` })
  const stamp = `${Date.now()}`.slice(-8)
  const orders: string[] = []
  const errors: string[] = []
  const expected = { goneTask: false }

  tablet.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  tablet.on('console', (message) => {
    // The reload of a cancelled task answers 404 by design; the browser logs that request.
    if (message.type() === 'error' && !(expected.goneTask && message.text().includes('404'))) errors.push(`console: ${message.text()}`)
  })
  tablet.on('response', (response) => {
    const gone = expected.goneTask && response.status() === 404 && response.url().includes('/api/mechanic/tasks/')
    if (response.status() >= 400 && /\/(api|socket\.io)\//.test(response.url()) && !gone) errors.push(`${response.status()}: ${response.url()}`)
  })

  await applyApiBearerToken(tablet, fixture.mechanicAuthToken)
  // The dev server's realtime token is the owner's: swap it in the Socket.IO connect packet for the mechanic's.
  await tablet.route('**/socket.io/**', async (route) => {
    const body = route.request().postData()
    await route.continue(body?.includes(fixture.ownerAuthToken) ? { postData: body.replace(fixture.ownerAuthToken, fixture.mechanicAuthToken) } : {})
  })
  const joined = tablet.waitForResponse((response) => response.url().includes('/socket.io/') && response.request().method() === 'POST')
  await tablet.goto('/mechanic/queue')
  await expect(tablet.getByRole('heading', { name: workshopDe.mechanic.queue.title })).toBeVisible()
  await joined

  return {
    fixture,
    headers,
    tablet,
    office,
    stamp,
    errors,
    expected,
    async createOrder(title: string, complaint: string) {
      const vehicle = await ok<{ id: string }>(
        await office.post('/api/vehicles', {
          headers,
          data: { customer_id: fixture.customerId, make: 'Skoda', model: 'Octavia', year: 2019, vin: `WVWE2E318${`${Date.now()}`.slice(-8)}`, plate: `W-${`${Date.now()}`.slice(-5)}` },
        }),
      )
      const order = await ok<{ id: string }>(
        await office.post('/api/workshop/orders', {
          headers,
          data: { customerId: fixture.customerId, vehicleId: vehicle.id, status: 'INTAKE', odometer: 1000, fuelLevel: 50, reportedIssue: complaint },
        }),
      )
      orders.push(order.id)
      await ok(await office.post(`/api/workshop/orders/${order.id}/tasks`, { headers, data: { title } }))
      const detail = await ok<{ tasks: { id: string; title: string; lineItemsVersion: number }[] }>(
        await office.get(`/api/workshop/orders/${order.id}`, { headers }),
      )
      return { orderId: order.id, task: detail.tasks.find((candidate) => candidate.title === title)! }
    },
    async assign(orderId: string, mechanicId: string | null) {
      await ok(await office.patch('/api/workshop/board/assign', { headers, data: { orderId, mechanicId } }))
    },
    /** The notice, once its toast has faded in: a screenshot must show it. */
    async notice(kind: keyof typeof commonDe.shell.mechanicNotices, title: string) {
      const toast = tablet.locator('[data-sonner-toast]').filter({ hasText: commonDe.shell.mechanicNotices[kind].replace('{{title}}', title) })
      await expect(toast).toBeVisible({ timeout: 20_000 })
      await expect(toast).toHaveCSS('opacity', '1')
    },
    async noticesGone() {
      await expect(tablet.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    },
    async shot(name: string) {
      await testInfo.attach(`${name}-de-${viewport.name}`, { body: await tablet.screenshot(), contentType: 'image/png' })
    },
    /** The fixture tenant is shared: leave no own work in the mechanic's queue. */
    async close() {
      for (const orderId of orders) {
        await office.patch('/api/workshop/board/assign', { headers, data: { orderId, mechanicId: null } })
      }
      await office.dispose()
      await context.close()
    },
  }
}
