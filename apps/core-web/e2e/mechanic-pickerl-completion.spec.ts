import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-3190: a §57a task is completed only with every point answered, every defect noted and reported or declined. */
const TASK_ID = '7c1a5b0e-31d0-4f57-a3f0-57a000003190'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const copy = deWorkshop.mechanic.taskDetail.complete
const completeLabel = deWorkshop.mechanic.taskDetail.header.complete

type Item = { id: string; label_snapshot: string; passed: boolean | null; notes: string | null }

const items = (patch: (index: number) => Partial<Item> = () => ({})): Item[] =>
  Array.from({ length: 12 }, (_, i) => ({
    id: `item-${i + 1}`,
    label_snapshot: `Prüfpunkt ${i + 1}`,
    passed: null,
    notes: null,
    ...patch(i),
  }))

function detail(status: string) {
  return {
    taskId: TASK_ID,
    taskTitle: '§57a Begutachtung',
    taskStatus: status,
    hasOpenLaborEntry: status !== 'DONE',
    hasPickerlChecklist: true,
    mechanicNotes: '',
    orderId: 'order-57a',
    orderNumber: 'WO-2026-0076',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    blockedByParts: false,
    lineItems: [],
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

type Calls = { complete: number; findings: number; notes: string[] }

async function openTask(page: Page, checklist: Item[], options: { refuse?: boolean; language?: 'en' } = {}) {
  const calls: Calls = { complete: 0, findings: 0, notes: [] }
  const problems: string[] = []
  let status = 'IN_PROGRESS'
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && !(options.refuse && response.status() === 409)) {
      problems.push(`${response.status()}: ${response.url()}`)
    }
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !(options.refuse && message.text().includes('status of 409'))) {
      problems.push(`console: ${message.text()}`)
    }
  })
  if (options.language) {
    await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), options.language)
  }
  const route = (path: string, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body())))
  await route('/api/me/sites', () => [])
  await route('/api/saved-views', () => [])
  await route('/api/mechanic/queue', () => ({ data: [] }))
  await route('/api/vehicles/v1/notices', () => [])
  await route('/api/hr/me/clock', () => ({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }))
  await route(`/api/mechanic/tasks/${TASK_ID}`, () => detail(status))
  await route(`/api/mechanic/tasks/${TASK_ID}/checklist`, () => ({ id: 'c1', title: '§57a Vorbereitung', items: checklist }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/diagnostics`), (r) => {
    const { mechanicNotes } = r.request().postDataJSON() as { mechanicNotes: string }
    calls.notes.push(mechanicNotes)
    return r.fulfill(json({ taskId: TASK_ID, mechanicNotes }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/findings`), (r) => {
    calls.findings += 1
    return r.fulfill(
      json(
        { proposalId: 'p1', traceId: 't1', actionType: 'workshop_order.mechanic_finding', status: 'PENDING', createdAt: '2026-12-08T07:41:00.000Z' },
        201,
      ),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (r) => {
    calls.complete += 1
    if (options.refuse) {
      return r.fulfill(json({ statusCode: 409, code: 'WORKSHOP_INSPECTION_ITEMS_OPEN', message: 'open', open: '1' }, 409))
    }
    status = 'DONE'
    return r.fulfill(json(detail(status)))
  })
  await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
  await expect(page.getByText('Prüfpunkt 1', { exact: true })).toBeVisible()
  return { calls, problems }
}

async function openDialog(page: Page, label = completeLabel) {
  await page.getByRole('button', { name: label, exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toBeVisible()
  return dialog
}

async function expectUsable(page: Page) {
  const dialog = page.getByRole('alertdialog')
  // The dialog zooms in: measure only once it has settled.
  await dialog.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
  const frame = (await dialog.boundingBox())!
  for (const button of await dialog.getByRole('button').all()) {
    const box = (await button.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(frame.x)
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width)
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

const done = (i: number): Partial<Item> => ({ passed: true, ...(i === 0 ? { passed: false, notes: 'Leitung korrodiert' } : {}) })
const defectLine = copy.defectLine.replace('{{label}}', 'Prüfpunkt 1').replace('{{note}}', 'Leitung korrodiert')

for (const width of [375, 1024]) {
  test.describe(`§57a completion (AUT-3190, ${width}px)`, () => {
    test.use({ viewport: { width, height: width === 375 ? 812 : 768 } })

    test('WHEN 11 points are open and 1 is a defect THEN the dialog says so and leads to the first open point', async ({ page }, testInfo) => {
      const { calls, problems } = await openTask(page, items((i) => (i === 0 ? { passed: false } : {})))
      const dialog = await openDialog(page)

      await expect(dialog.getByText('11 von 12 Punkten offen, 1 Mangel')).toBeVisible()
      await expect(dialog.getByRole('button', { name: copy.confirm })).toHaveCount(0)
      await expectUsable(page)
      await testInfo.attach(`pickerl-complete-open-points-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: copy.goToOpen }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'OK: Prüfpunkt 2', exact: true })).toBeFocused()
      expect(calls.complete).toBe(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`pickerl-complete-first-open-focused-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a defect has no note THEN completion is not offered and the note field is focused', async ({ page }, testInfo) => {
      const { calls, problems } = await openTask(page, items((i) => ({ passed: i !== 0 })))
      const dialog = await openDialog(page)

      await expect(dialog.getByText(copy.noteMissing)).toBeVisible()
      await expect(dialog.getByRole('button', { name: copy.confirm })).toHaveCount(0)
      await expectUsable(page)
      await testInfo.attach(`pickerl-complete-note-missing-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: copy.addNote }).click()
      await expect(page.getByRole('textbox', { name: 'Notiz: Prüfpunkt 1', exact: true })).toBeFocused()
      expect(calls.complete).toBe(0)
      expect(problems, 'console, page and request errors').toEqual([])
    })

    test('WHEN a noted defect is sent to the advisor THEN the finding carries the point and the task completes', async ({ page }, testInfo) => {
      const { calls, problems } = await openTask(page, items(done))
      const dialog = await openDialog(page)

      await expect(dialog.getByText(defectLine)).toBeVisible()
      await expectUsable(page)
      await testInfo.attach(`pickerl-complete-report-offer-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: copy.sendReport }).click()
      await expect(dialog.getByRole('button', { name: copy.confirm })).toBeVisible()
      expect(calls.findings).toBe(1)
      expect(calls.notes.at(-1)).toBe(defectLine)
      await testInfo.attach(`pickerl-complete-reported-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: copy.confirm }).click()
      await expect(dialog).toHaveCount(0)
      expect(calls.complete).toBe(1)
      expect(problems, 'console, page and request errors').toEqual([])
    })

    test('WHEN the mechanic declines the report on purpose THEN the task completes without a finding', async ({ page }, testInfo) => {
      const { calls, problems } = await openTask(page, items(done))
      const dialog = await openDialog(page)

      await dialog.getByRole('button', { name: copy.skipReport }).click()
      await expect(dialog).toHaveCount(0)
      expect(calls).toMatchObject({ complete: 1, findings: 0 })
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`pickerl-complete-declined-done-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test.describe('§57a completion, other states (AUT-3190, 375px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('EN: open points and defects are named', async ({ page }, testInfo) => {
    const { problems } = await openTask(page, items((i) => (i === 0 ? { passed: false } : {})), { language: 'en' })
    const dialog = await openDialog(page, enWorkshop.mechanic.taskDetail.header.complete)

    await expect(dialog.getByText('11 of 12 points open, 1 defect')).toBeVisible()
    await expectUsable(page)
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('pickerl-complete-open-points-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the server refuses a stale completion THEN the reason is shown in words', async ({ page }, testInfo) => {
    const { calls, problems } = await openTask(page, items(() => ({ passed: true })), { refuse: true })
    const dialog = await openDialog(page)

    await dialog.getByRole('button', { name: copy.confirm }).click()

    const toast = page
      .locator('[data-sonner-toast]')
      .filter({ hasText: deErrors.codes.WORKSHOP_INSPECTION_ITEMS_OPEN.replace('{{open}}', '1') })
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect(toast).toHaveCSS('opacity', '1')
    expect(calls.complete).toBe(1)
    expect(problems, 'only the intended 409 is allowed').toEqual([])
    await testInfo.attach('pickerl-complete-refused-409-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
