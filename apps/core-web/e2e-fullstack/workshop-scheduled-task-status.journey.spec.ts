import { test, expect } from '@playwright/test'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'
import { DE_FULLSTACK_STATUS } from './de-copy.ts'
import { apiBase, authHeaders } from './workshop-checkout-invoice.flow.support.ts'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

test.describe('Full-stack AUT-2408: scheduled appointment keeps "Geplant" when work is added', () => {
  test('adding a task via "Neue Aufgabe…" leaves the order SCHEDULED after reload', async ({ page, request }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = authHeaders(fixture)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('response', (response) => {
      if (response.status() >= 400 && response.url().includes('/api/')) {
        errors.push(`${response.status()}: ${response.url()}`)
      }
    })

    const vehicleResponse = await request.post(`${apiBase()}/vehicles`, {
      headers,
      data: {
        customer_id: fixture.customerId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `WVWE2E${Date.now().toString().slice(-11)}`,
        plate: `W-2408-${Date.now().toString().slice(-4)}`,
      },
    })
    expect(vehicleResponse.ok()).toBeTruthy()
    const vehicle = (await vehicleResponse.json()) as { id: string }

    const resourcesResponse = await request.get(`${apiBase()}/workshop/resources`, { headers })
    expect(resourcesResponse.ok()).toBeTruthy()
    const resources = (await resourcesResponse.json()) as { bays: { id: string }[] }
    const bayId = resources.bays[0]?.id
    expect(bayId).toBeTruthy()

    // A weekday 3 to 12 weeks ahead, varying per run, in the afternoon: the bay is shared with
    // seeded and earlier orders, so a fixed near-term slot can already be occupied.
    const startAt = new Date(Date.now() + (21 + (Date.now() % 63)) * 24 * 60 * 60 * 1000)
    startAt.setUTCHours(13, 0, 0, 0)
    while (startAt.getUTCDay() === 0 || startAt.getUTCDay() === 6) {
      startAt.setUTCDate(startAt.getUTCDate() + 1)
    }
    const endAt = new Date(startAt.getTime() + 4 * 60 * 60 * 1000)
    const scheduledResponse = await request.post(`${apiBase()}/workshop/orders`, {
      headers,
      data: {
        customerId: fixture.customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: startAt.toISOString(),
        scheduledEndAt: endAt.toISOString(),
      },
    })
    expect(scheduledResponse.ok(), `${scheduledResponse.status()} ${await scheduledResponse.text()}`).toBeTruthy()
    const order = (await scheduledResponse.json()) as { id: string; order_number: string }

    await gotoWithReadySession(page, `/workshop/orders/${order.id}`)
    const addTask = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/workshop/orders/${order.id}/tasks`) &&
        response.request().method() === 'POST',
    )
    await page.getByPlaceholder(workshopDe.taskList.newTaskPlaceholder).fill('Kupplung')
    await page.getByPlaceholder(workshopDe.taskList.newTaskPlaceholder).press('Enter')
    expect((await addTask).ok()).toBeTruthy()
    await expect(page.getByText('Kupplung').first()).toBeVisible()

    await page.reload()
    await expect(page.getByText('Kupplung').first()).toBeVisible()
    await expect(page.getByText(DE_FULLSTACK_STATUS.SCHEDULED, { exact: true }).first()).toBeVisible()
    await testInfo.attach('aut-2408-order-detail-scheduled-badge-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // The task row sits below the fold: scroll it into view for the second image.
    // scrollIntoViewIfNeeded is a no-op when the row is only hidden behind the sticky footer: force a centred scroll.
    const taskRow = page.getByText('Kupplung').first()
    await taskRow.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(taskRow).toBeInViewport()
    // Fail instead of attaching a misleading image when something (sticky footer) covers the row.
    await expect
      .poll(() =>
        taskRow.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return !!top && el.contains(top)
        }),
      )
      .toBe(true)
    await testInfo.attach('aut-2408-order-detail-scheduled-after-task-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const detail = await request.get(`${apiBase()}/workshop/orders/${order.id}`, { headers })
    expect(((await detail.json()) as { status: string }).status).toBe('SCHEDULED')
    expect(errors).toEqual([])
  })
})
