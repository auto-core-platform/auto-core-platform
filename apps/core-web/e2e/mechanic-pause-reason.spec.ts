import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-1501: no preselected pause reason; a listed reason pauses in one tap; "Sonstiges" asks for a short text. */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const pause = deWorkshop.mechanic.taskDetail.pause

const queueItem = {
  taskId: TASK_ID,
  taskTitle: 'Demo task',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB' },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-08-27',
  partLines: [],
  updatedAt: '2026-08-27T10:00:00.000Z',
}
const taskDetail = {
  ...queueItem,
  hasOpenLaborEntry: true,
  mechanicNotes: '',
  odometer: 80000,
  vehicle: { ...queueItem.vehicle, vin: 'VIN123' },
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
}

async function setup(page: Page, width = 375) {
  const payloads: unknown[] = []
  let paused = false
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [queueItem] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
    route.fulfill(json(paused ? { ...taskDetail, taskStatus: 'PAUSED', hasOpenLaborEntry: false } : taskDetail)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/pause`), (route) => {
    payloads.push(route.request().postDataJSON())
    paused = true
    return route.fulfill(json({ ...taskDetail, taskStatus: 'PAUSED', hasOpenLaborEntry: false }))
  })
  await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
  await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
  await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.header.pause }).click()
  return payloads
}

test.describe('Mechanic pause reason (AUT-1501)', () => {
  test('nothing is preselected and a listed reason pauses with one tap', async ({ page }, testInfo) => {
    const payloads = await setup(page)
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('button', { name: pause.reasons.WAITING_PARTS })).toBeVisible()
    await expect(dialog.getByRole('button', { name: pause.confirm })).toHaveCount(0)
    expect(payloads).toEqual([])
    await testInfo.attach('aut-1501-pause-dialog-no-preselection-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: pause.reasons.WAITING_CUSTOMER }).click()
    await expect(dialog).toBeHidden()
    expect(payloads).toEqual([{ pauseReason: 'WAITING_CUSTOMER' }])
  })

  test('"Sonstiges" needs a short text before the pause is sent', async ({ page }, testInfo) => {
    const payloads = await setup(page)
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: pause.reasons.OTHER }).click()
    const confirm = dialog.getByRole('button', { name: pause.confirm })
    await expect(confirm).toBeDisabled()
    expect(payloads).toEqual([])
    const note = dialog.getByLabel(pause.noteLabel)
    await expect(note).toBeFocused()
    await expect(dialog.getByText(pause.noteLabel, { exact: false }).first()).toBeVisible()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(pause.confirmDisabledReason)
    await testInfo.attach('aut-2710-pause-dialog-other-locked-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByTestId('pause-note-input').fill('Bühne belegt')
    await expect(confirm).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('aut-1501-pause-dialog-other-note-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()
    await expect(dialog).toBeHidden()
    expect(payloads).toEqual([{ pauseReason: 'OTHER', pauseNote: 'Bühne belegt' }])
    await expect(page.getByRole('heading', { name: 'Demo task' }).locator('..').getByText('Pausiert')).toBeVisible()
    await expect(page.getByText('In Bearbeitung')).toHaveCount(0)
    await testInfo.attach('aut-1501-task-paused-after-other-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('"Sonstiges" at 1280 px: focus in the labelled field, a locked confirm always shows its reason', async ({ page }, testInfo) => {
    await setup(page, 1280)
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: pause.reasons.OTHER }).click()
    const confirm = dialog.getByRole('button', { name: pause.confirm })
    const note = dialog.getByTestId('pause-note-input')
    await expect(note).toBeFocused()
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(pause.confirmDisabledReason)
    await note.fill('   ')
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toBeVisible()
    await testInfo.attach('aut-2710-pause-dialog-other-locked-reason-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a colleague takes over THEN card and task show the pause reason without overflow (AUT-3200)', async ({ page }, testInfo) => {
    const lastPause = {
      reason: 'OTHER',
      note: 'Schicht zu Ende, rechte Seite fehlt noch, Bremssattel hinten noch kontrollieren',
      pausedAt: '2026-08-27T14:02:00.000Z',
      predecessorName: 'Lukas Hofer',
    }
    const paused = { taskStatus: 'PAUSED', hasOpenLaborEntry: false, lastPause }
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [{ ...queueItem, ...paused }] })))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
      route.fulfill(json({ ...taskDetail, ...paused, laborMinutesTotal: 90 })),
    )
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, '').navigate('/mechanic/queue')
    const cardReason = page.getByTestId('mechanic-queue-card-pause-reason')
    await expect(cardReason).toHaveText(lastPause.note)
    expect(await cardReason.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await page.getByRole('link', { name: /Demo task/ }).click()
    const line = page.getByTestId('task-last-pause')
    await expect(line).toContainText('Pausiert von Lukas Hofer')
    await expect(line).toContainText(lastPause.note)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await testInfo.attach('aut-3200-task-handover-pause-reason-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
