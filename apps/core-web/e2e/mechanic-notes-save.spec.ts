import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

const TASK_ID = '22222222-2222-2222-2222-222222222222'
const NOTE = 'Bremsleitung angerostet'
const texts = deWorkshop.mechanic.taskDetail

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** A small stand-in for the server: it keeps the notes and records which write arrived in which order. */
async function mockServer(page: Page, taskStatus: 'IN_PROGRESS' | 'NOT_STARTED' = 'IN_PROGRESS') {
  const server = { notes: '', writes: [] as string[], connectionLost: false, offline: false, status: taskStatus as string }
  const task = () => ({
    taskId: TASK_ID,
    taskTitle: 'Bremsbeläge vorne erneuern',
    taskStatus: server.status,
    hasOpenLaborEntry: server.status === 'IN_PROGRESS',
    ...(server.status === 'NOT_STARTED' && {
      runningTask: { taskId: 'other', taskTitle: 'Ölwechsel', orderNumber: 'WO-2026-0002', plate: 'W-1', startedAt: '2026-04-28T08:00:00.000Z' },
    }),
    mechanicNotes: server.notes,
    orderId: 'order-1',
    orderNumber: 'WO-2026-0001',
    reportedComplaint: 'Bremsen quietschen',
    odometer: 80000,
    vehicle: { id: 'v1', make: 'BMW', model: '320d', year: 2022, vin: 'VIN123', plate: 'W-TEST-1' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    lineItems: [],
    createdAt: '2026-04-28T10:00:00.000Z',
    updatedAt: '2026-04-28T10:00:00.000Z',
  })
  const api = (path: string) => AutoCorePage.apiRouteMatcher(path)
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(api(path), (route) => route.fulfill(json([])))
  }
  for (const path of ['/api/mechanic/queue', '/api/tyre-sets/by-vehicle/v1']) {
    await page.route(api(path), (route) => route.fulfill(json({ data: [] })))
  }
  await page.route(api('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(api(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task())))
  await page.route(api(`/api/mechanic/tasks/${TASK_ID}/diagnostics`), (route) => {
    // Route mocks also answer while the context is offline, so "offline" drops the request like the network would.
    if (server.offline) return route.abort('internetdisconnected')
    if (server.connectionLost) return route.abort('connectionfailed')
    server.notes = (route.request().postDataJSON() as { mechanicNotes: string }).mechanicNotes
    server.writes.push('diagnostics')
    return route.fulfill(json({ taskId: TASK_ID, mechanicNotes: server.notes }))
  })
  for (const [action, status] of Object.entries({ complete: 'DONE', pause: 'WAITING_PARTS', switch: 'IN_PROGRESS' })) {
    await page.route(api(`/api/mechanic/tasks/${TASK_ID}/${action}`), (route) => {
      if (server.offline) return route.abort('internetdisconnected')
      server.writes.push(action)
      server.status = status
      return route.fulfill(json(task()))
    })
  }
  await page.route(api(`/api/mechanic/tasks/${TASK_ID}/media/uploads`), (route) => {
    if (server.offline) return route.abort('internetdisconnected')
    return route.fulfill(json({ uploadUrl: 'https://storage.test/upload', formFields: {}, storageKey: 'k', storageBucket: 'b' }))
  })
  await page.route('https://storage.test/upload', (route) =>
    route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.route(api(`/api/mechanic/tasks/${TASK_ID}/media`), (route) => {
    server.writes.push('media')
    return route.fulfill(json({ id: 'media-1' }))
  })
  return server
}

async function openTask(page: Page) {
  await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)
  const field = page.getByRole('textbox', { name: texts.diagnostics.title })
  await expect(field).toBeEnabled()
  return field
}

const actions = [
  {
    name: 'complete',
    taskStatus: 'IN_PROGRESS' as const,
    shows: (page: Page) => expect(page.getByRole('button', { name: texts.header.complete, exact: true })).toHaveCount(0),
    run: async (page: Page) => {
      await page.getByRole('button', { name: texts.header.complete, exact: true }).click()
      // AUT-4463: the typed note was not sent as a finding, so the dialog says so.
      await page.getByRole('alertdialog').getByRole('button', { name: texts.complete.unsent.finishWithout }).click()
    },
  },
  {
    name: 'pause',
    taskStatus: 'IN_PROGRESS' as const,
    shows: (page: Page) => expect(page.getByRole('button', { name: texts.header.resume, exact: true })).toBeVisible(),
    run: async (page: Page) => {
      await page.getByRole('button', { name: texts.header.pause, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: texts.pause.reasons.WAITING_PARTS }).click()
    },
  },
  {
    name: 'switch',
    taskStatus: 'NOT_STARTED' as const,
    shows: (page: Page) => expect(page.getByRole('button', { name: texts.header.pause, exact: true })).toBeVisible(),
    run: async (page: Page) => {
      await page.getByRole('button', { name: texts.header.start, exact: true }).click()
      const dialog = page.getByRole('alertdialog')
      await dialog.getByRole('radio', { name: texts.switch.reasons.WAITING_PARTS }).click()
      await dialog.getByRole('button', { name: texts.switch.confirm }).click()
    },
  },
]

test.describe('Mechanic diagnosis note is not lost (AUT-3187)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const action of actions) {
    test(`${action.name} right after typing stores the note first`, async ({ page }, testInfo) => {
      const server = await mockServer(page, action.taskStatus)
      const field = await openTask(page)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
      page.on('requestfailed', (request) => errors.push(request.url()))
      page.on('response', (response) => response.status() >= 400 && errors.push(response.url()))

      await field.fill(NOTE)
      await action.run(page)

      await expect.poll(() => server.writes).toEqual(['diagnostics', action.name])
      expect(server.notes).toBe(NOTE)
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(page.getByText(texts.saveState.saving)).toHaveCount(0)
      expect(errors).toEqual([])
      await action.shows(page)
      await expect(field).toHaveValue(NOTE)
      if (action.name === 'complete') await expect(field).toBeDisabled()
      // Centred, so the bottom navigation covers neither the note nor its save state.
      await field.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await expect(page.getByText(texts.saveState.saved)).toBeInViewport()
      await testInfo.attach(`mechanic-notes-${action.name}-saved-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`${action.name} is held back while the note cannot be saved`, async ({ page }, testInfo) => {
      const server = await mockServer(page, action.taskStatus)
      server.connectionLost = true
      const field = await openTask(page)

      await field.fill(NOTE)
      await action.run(page)

      const failed = page.getByRole('alert').filter({ hasText: texts.saveState.failed })
      const retry = failed.getByRole('button', { name: texts.saveState.retry })
      await expect(retry).toBeVisible()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(field).toHaveValue(NOTE)
      await expect(field).toBeEnabled()
      await expect(page.getByText(texts.saveState.saving)).toHaveCount(0)
      expect(server.writes).toEqual([])
      expect((await retry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await failed.scrollIntoViewIfNeeded()
      await testInfo.attach(`mechanic-notes-${action.name}-blocked-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      server.connectionLost = false
      await retry.click()

      await expect(failed).toHaveCount(0)
      expect(server.notes).toBe(NOTE)
      expect(server.writes).toEqual(['diagnostics'])
    })
  }

  test('the note is sent by itself once the connection is back', async ({ page }, testInfo) => {
    const server = await mockServer(page)
    server.connectionLost = true
    const field = await openTask(page)

    await field.fill(NOTE)
    await expect(page.getByText(texts.saveState.error)).toBeVisible()
    server.connectionLost = false

    // No tap and no "online" event: the browser believed it was online the whole time.
    await expect(page.getByText(texts.saveState.saved)).toBeVisible({ timeout: 15_000 })
    expect(server.notes).toBe(NOTE)
    await expect(page.getByRole('alert').filter({ hasText: texts.saveState.failed })).toHaveCount(0)
    await testInfo.attach('mechanic-notes-resent-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a typed note was not sent THEN finishing offers to send it', async ({ page }, testInfo) => {
    await mockServer(page)
    const field = await openTask(page)

    await field.fill(NOTE)
    await page.getByRole('button', { name: texts.header.complete, exact: true }).click()

    const dialog = page.getByRole('alertdialog')
    const finishWithout = dialog.getByRole('button', { name: texts.complete.unsent.finishWithout })
    await expect(dialog.getByRole('button', { name: texts.complete.unsent.sendAndFinish })).toBeInViewport()
    await expect(finishWithout).toBeInViewport()
    await expect.poll(async () => Math.round((await finishWithout.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('mechanic-finish-unsent-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  test('leaving the page saves the note at once', async ({ page }) => {
    const server = await mockServer(page)
    const field = await openTask(page)

    await field.fill(NOTE)
    await page.getByRole('button', { name: texts.header.backAria }).click()

    await expect.poll(() => server.notes).toBe(NOTE)
  })

  test('the failure and the retry are English for an English user', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    const server = await mockServer(page)
    server.connectionLost = true
    await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)
    const state = enWorkshop.mechanic.taskDetail.saveState

    await page.getByRole('textbox', { name: enWorkshop.mechanic.taskDetail.diagnostics.title }).fill(NOTE)

    const failed = page.getByRole('alert').filter({ hasText: state.failed })
    await expect(failed.getByRole('button', { name: state.retry })).toBeVisible()
    await failed.scrollIntoViewIfNeeded()
    await testInfo.attach('mechanic-notes-failed-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the network drops THEN the page says so, nothing hangs and note and photo follow later (AUT-3198)', async ({ page, context }, testInfo) => {
    const server = await mockServer(page)
    const field = await openTask(page)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().includes('ERR_INTERNET_DISCONNECTED')) errors.push(message.text())
    })

    server.offline = true
    await context.setOffline(true)

    await expect(page.getByText(deCommon.shell.offlineTask)).toBeVisible({ timeout: 2000 })
    await field.fill(NOTE)
    await expect(page.getByText(texts.saveState.waiting)).toBeVisible()
    await page.locator('input[capture="environment"]').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('jpeg') })
    const waiting = page.getByText(texts.media.waiting_one.replace('{{count}}', '1'))
    await expect(waiting).toBeVisible()

    await page.getByRole('button', { name: texts.header.pause, exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: texts.pause.reasons.WAITING_PARTS }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: deErrors.generic.offline })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await waiting.scrollIntoViewIfNeeded()
    await testInfo.attach('mechanic-task-offline-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    server.offline = false
    await context.setOffline(false)

    await expect.poll(() => [...server.writes].sort()).toEqual(['diagnostics', 'media'])
    await expect(page.getByText(deCommon.shell.offlineTask)).toHaveCount(0)
    await expect(waiting).toHaveCount(0)
    expect(server.notes).toBe(NOTE)
    expect(errors).toEqual([])
  })
})
