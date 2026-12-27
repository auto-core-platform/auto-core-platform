import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/**
 * AUT-1479: open part lines are visible on the task before "Abschließen" is tapped, and a refused completion names the parts.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const taskDetailText = deWorkshop.mechanic.taskDetail

const openLine = {
  id: 'line-1',
  type: 'PART',
  description: 'Oil Filter – Continental',
  qty: 2,
  partExecutionStatus: 'PENDING_PICK',
  blocksCompletion: true,
}
const issuedLine = {
  id: 'line-2',
  type: 'PART',
  description: 'Engine oil 5W-30',
  qty: 1,
  partExecutionStatus: 'CONSUMED',
  blocksCompletion: false,
}

function detail(lineItems: unknown[], blockedByParts: boolean, stagingToteCode: string | null = null) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Ölservice nach Herstellervorgabe',
    taskStatus: 'IN_PROGRESS',
    hasOpenLaborEntry: true,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    stagingToteCode,
    sequence: 1,
    scheduledDate: null,
    blockedByParts,
    lineItems,
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

/** Console errors, page errors, failed requests and 4xx/5xx responses, minus an explicitly allowed intended refusal. */
function collectProblems(page: Page, allowed?: { status: number; urlPart: string }) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (allowed && message.text().includes(`status of ${allowed.status}`) && message.location().url.includes(allowed.urlPart)) return
    problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() < 400) return
    if (allowed && response.status() === allowed.status && response.url().includes(allowed.urlPart)) return
    problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, task: () => unknown) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task())))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

const completeButton = (page: Page) => page.getByRole('button', { name: taskDetailText.header.complete, exact: true })

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
  { name: '1280', width: 1280, height: 900 },
]) {
  test.describe(`Mechanic task with open parts (AUT-1479, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('open part is marked and Abschließen is disabled before tapping', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail([openLine, issuedLine], true))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText('Oil Filter – Continental')).toBeVisible()
      await expect(completeButton(page)).toBeDisabled()
      await expect(completeButton(page)).not.toHaveAttribute('title')
      // Visible without hover, so it also reads on a touch viewport.
      await expect(page.locator('#task-complete-reason')).toHaveText(taskDetailText.header.completeBlocked)
      await expect(completeButton(page)).toHaveAccessibleDescription(taskDetailText.header.completeBlocked)
      await expect(page.getByText(taskDetailText.parts.status.PENDING_PICK, { exact: true })).toHaveCount(1)
      await expect(page.getByRole('button', { name: taskDetailText.parts.blockedHintLabel })).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-open-disabled-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('office-planned line without status gets no chip; requested line shows only one status (AUT-2611)', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      const plannedLine = { id: 'line-3', type: 'PART', description: 'Bremsscheibe vorn', qty: 1, partExecutionStatus: null, blocksCompletion: false }
      await mockApis(page, () => detail([plannedLine, openLine], true))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      const planned = page.getByRole('listitem').filter({ hasText: plannedLine.description })
      const requested = page.getByRole('listitem').filter({ hasText: openLine.description })
      await expect(planned).toBeVisible()
      await expect(planned.getByText(taskDetailText.parts.status.REQUESTED)).toHaveCount(0)
      await expect(planned.getByText('Ohne Status')).toHaveCount(0)
      await expect(requested.getByText(taskDetailText.parts.status.PENDING_PICK, { exact: true })).toHaveCount(1)
      await expect(requested.getByText('Offen', { exact: true })).toHaveCount(0)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-one-status-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('all parts issued: Abschließen is enabled and nothing is marked open', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail([issuedLine], false))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText('Engine oil 5W-30')).toBeVisible()
      await expect(completeButton(page)).toBeEnabled()
      await expect(page.locator('#task-complete-reason')).toHaveCount(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-issued-enabled-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Mechanic task completion refused by the server (AUT-1479)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('stale detail: 409 names the open part and the task reloads as blocked', async ({ page }, testInfo) => {
    const problems = collectProblems(page, { status: 409, urlPart: `/api/mechanic/tasks/${TASK_ID}/complete` })
    let reloaded = false
    await mockApis(page, () => (reloaded ? detail([openLine], true) : detail([{ ...openLine, blocksCompletion: false }], false)))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (route) => {
      reloaded = true
      return route.fulfill(
        json(
          {
            statusCode: 409,
            code: 'MECHANIC_TASK_PARTS_OPEN',
            message: 'Task cannot be completed while part lines are still open.',
            parts: 'Oil Filter – Continental ×2',
          },
          409,
        ),
      )
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await completeButton(page).click()
    await page.getByRole('alertdialog').getByRole('button', { name: taskDetailText.complete.confirm }).click()

    const expected = deErrors.codes.MECHANIC_TASK_PARTS_OPEN.replace('{{parts}}', 'Oil Filter – Continental ×2')
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: expected })
    await expect(toast).toBeVisible()
    // The toast fades in: capture only once it is fully mounted and opaque.
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(completeButton(page)).toBeDisabled()
    await expect(page.getByText(taskDetailText.parts.status.PENDING_PICK, { exact: true })).toHaveCount(1)
    expect(problems, 'only the intended 409 on complete is allowed').toEqual([])
    await testInfo.attach('mechanic-parts-open-409-toast-only-de-375', {
      body: await toast.screenshot(),
      contentType: 'image/png',
    })
    await testInfo.attach('mechanic-parts-open-409-toast-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/**
 * AUT-2039: a staged part is handed over with one tap ("Teile erhalten"), which books it out and unlocks Abschließen.
 */
const stagedLine = {
  id: 'line-3',
  type: 'PART',
  description: 'Bremsbeläge vorne',
  qty: 2,
  partExecutionStatus: 'STAGED',
  blocksCompletion: true,
}
const receivedLine = { ...stagedLine, partExecutionStatus: 'CONSUMED', blocksCompletion: false }
const receivePath = `/api/mechanic/tasks/${TASK_ID}/parts/${stagedLine.id}/receive`
const receiveButton = (page: Page) =>
  page.getByRole('button', { name: taskDetailText.parts.receiveAria.replace('{{description}}', stagedLine.description) })

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
]) {
  test.describe(`Mechanic hands over staged parts (AUT-2039, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('staged part: one status, receive button shown, Abschließen disabled', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail([stagedLine], true))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText(stagedLine.description)).toBeVisible()
      await expect(page.getByText(taskDetailText.parts.status.STAGED, { exact: true })).toBeVisible()
      await expect(receiveButton(page)).toBeVisible()
      expect((await receiveButton(page).boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await expect(completeButton(page)).toBeDisabled()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-staged-receive-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('receive: line shows Ausgegeben and Abschließen becomes enabled', { tag: ['@golden-stock', '@golden-workshop'] }, async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      let received = false
      await mockApis(page, () => (received ? detail([receivedLine], false) : detail([stagedLine], true)))
      await page.route(AutoCorePage.apiRouteMatcher(receivePath), (route) => {
        received = true
        return route.fulfill(json(detail([receivedLine], false)))
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await receiveButton(page).click()

      await expect(page.getByText(taskDetailText.parts.status.CONSUMED, { exact: true })).toBeVisible()
      await expect(receiveButton(page)).toHaveCount(0)
      await expect(completeButton(page)).toBeEnabled()
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-received-enabled-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Mechanic receive refused by the server (AUT-2039)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('422: error toast, line stays staged, Abschließen stays disabled', async ({ page }, testInfo) => {
    const problems = collectProblems(page, { status: 422, urlPart: receivePath })
    await mockApis(page, () => detail([stagedLine], true))
    await page.route(AutoCorePage.apiRouteMatcher(receivePath), (route) =>
      route.fulfill(json({ statusCode: 422, message: 'No staged parts to receive for this line.' }, 422)),
    )
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await receiveButton(page).click()

    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(receiveButton(page)).toBeEnabled()
    await expect(completeButton(page)).toBeDisabled()
    expect(problems, 'only the intended 422 on receive is allowed').toEqual([])
    await testInfo.attach('mechanic-parts-receive-422-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/**
 * AUT-2054: the mechanic sees in which tote the staged parts lie (task detail and queue card).
 */
const TOTE = 'ZZ-TOTE-W1'

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
]) {
  test.describe(`Mechanic sees the staging tote (AUT-2054, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('staged part shows the tote code on the task', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail([stagedLine], true, TOTE))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText(stagedLine.description)).toBeVisible()
      await expect(page.getByText(taskDetailText.parts.tote.replace('{{code}}', TOTE), { exact: true })).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-parts-tote-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Mechanic queue card names the staging tote (AUT-2054)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('all parts staged: card says where they are ready', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    await mockApis(page, () => detail([stagedLine], true, TOTE))
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(
        json({
          data: [
            {
              taskId: TASK_ID,
              taskTitle: 'Bremsen vorne',
              taskStatus: 'NOT_STARTED',
              orderId: 'order-1',
              orderNumber: 'WO-2026-0003',
              reportedComplaint: null,
              vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB' },
              bay: null,
              stagingToteCode: TOTE,
              sequence: 1,
              scheduledDate: null,
              hasOpenLaborEntry: false,
              partLines: [{ id: stagedLine.id, description: stagedLine.description, qty: 2, partExecutionStatus: 'STAGED', blocksCompletion: true }],
              updatedAt: '2026-08-27T10:00:00.000Z',
            },
          ],
        }),
      ),
    )
    await new AutoCorePage(page, '').navigate('/mechanic')

    await expect(page.getByText(deWorkshop.mechanic.queue.parts.readyIn.replace('{{code}}', TOTE), { exact: true })).toBeVisible()
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('mechanic-queue-tote-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

/**
 * AUT-2506: the assigned mechanic withdraws an open free-text part request, which unlocks Abschließen.
 */
const requestedLine = {
  id: 'line-4',
  type: 'PART',
  description: 'Wischerblatt hinten',
  qty: 1,
  partExecutionStatus: 'REQUESTED',
  blocksCompletion: true,
}
const cancelledLine = { ...requestedLine, partExecutionStatus: 'CANCELLED', blocksCompletion: false }

test.describe('Mechanic cancels an open part request (AUT-2506)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN "Anforderung stornieren" is tapped THEN the line is cancelled and Abschließen is possible', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    let cancelled = false
    await mockApis(page, () => (cancelled ? detail([cancelledLine], false) : detail([requestedLine], true)))
    let cancelCalls = 0
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts/${requestedLine.id}/cancel`), (route) => {
      cancelCalls += 1
      cancelled = true
      return route.fulfill(json(detail([cancelledLine], false)))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await expect(completeButton(page)).toBeDisabled()
    const cancelButton = page.getByRole('button', { name: /^Anforderung stornieren:/ })
    expect((await cancelButton.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await testInfo.attach('mechanic-request-open-cancel-button-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    await cancelButton.click()

    await expect(completeButton(page)).toBeEnabled()
    await expect(page.getByRole('button', { name: /^Anforderung stornieren:/ })).toHaveCount(0)
    expect(cancelCalls).toBe(1)
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('mechanic-request-cancelled-enabled-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})

/** AUT-2321: part quantities and labor hours use the number format of the UI language (DE "4,5", EN "4.5"). */
const quantityLines = [
  { id: 'q1', type: 'PART', description: 'Motoröl 5W-30', qty: 4.5, partExecutionStatus: 'REQUESTED', blocksCompletion: false },
  { id: 'q2', type: 'PART', description: 'Ölfilter', qty: 2, partExecutionStatus: 'REQUESTED', blocksCompletion: false },
  { id: 'q3', type: 'LABOR', itemNo: 'AW', description: 'Motoröl und Ölfilter wechseln', qty: 0.6, blocksCompletion: false },
]
const quantityCases = [
  { language: 'de', qty: deWorkshop.mechanic.taskDetail.parts.qty, hours: deWorkshop.mechanic.taskDetail.labor.hours_other, decimal: ',' },
  { language: 'en', qty: enWorkshop.mechanic.taskDetail.parts.qty, hours: enWorkshop.mechanic.taskDetail.labor.hours_other, decimal: '.' },
] as const

for (const { language, qty, hours, decimal } of quantityCases) {
  for (const width of [375, 1280]) {
    test.describe(`Mechanic task quantities (AUT-2321, ${language}, ${width}px)`, () => {
      test.use({ viewport: { width, height: 900 } })

      test('quantities and hours follow the language format, whole numbers have no decimals', async ({ page }, testInfo) => {
        const problems = collectProblems(page)
        await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
        await mockApis(page, () => detail(quantityLines, false))
        await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

        await expect(page.getByText(qty.replace('{{qty}}', `4${decimal}5`), { exact: true })).toBeVisible()
        await expect(page.getByText(qty.replace('{{qty}}', '2'), { exact: true })).toBeVisible()
        await expect(page.getByText(hours.replace('{{hours}}', `0${decimal}6`), { exact: true })).toBeVisible()
        await expect(page.getByTestId('task-labor-time')).toContainText(`0${decimal}6`)
        await expect(page.getByText(qty.replace('{{qty}}', `4${decimal === ',' ? '.' : ','}5`), { exact: true })).toHaveCount(0)
        expect(problems, 'console, page and request errors').toEqual([])
        await testInfo.attach(`mechanic-quantities-${language}-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    })
  }
}

/** AUT-2704: booked labor under 0,1 h shows minutes, never "0,0"; from 6 min hours with one decimal. */
const laborMinuteCases = [
  { language: 'de', minutes: 2, text: 'gesamt 2 Min. von 1,0 Std.' },
  { language: 'en', minutes: 2, text: 'logged 2 min of 1.0 hrs' },
  { language: 'de', minutes: 5, text: 'gesamt 5 Min. von 1,0 Std.' },
  { language: 'en', minutes: 5, text: 'logged 5 min of 1.0 hrs' },
  { language: 'de', minutes: 6, text: 'gesamt 0,1 von 1,0 Std.' },
  { language: 'en', minutes: 6, text: 'logged 0.1 of 1.0 hrs' },
] as const

for (const { language, minutes, text } of laborMinuteCases) {
  for (const width of [375, 1280]) {
    test.describe(`Mechanic task labor minutes (AUT-2704, ${minutes} min, ${language}, ${width}px)`, () => {
      test.use({ viewport: { width, height: 900 } })

      test('booked minutes show as minutes below 0,1 h and as hours from 6 min', async ({ page }, testInfo) => {
        const problems = collectProblems(page)
        await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
        const lines = [{ id: 'l1', type: 'LABOR', itemNo: 'AW', description: 'Ölwechsel', qty: 1, blocksCompletion: false }]
        await mockApis(page, () => ({ ...detail(lines, false), laborMinutesTotal: minutes }))
        await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

        const box = page.getByTestId('task-labor-time')
        await expect(box).toContainText(text)
        await expect(box).not.toContainText(/gesamt 0,0|logged 0\.0/)
        expect(problems, 'console, page and request errors').toEqual([])
        await testInfo.attach(`mechanic-labor-minutes-${minutes}-${language}-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      })
    })
  }
}
