import { test, expect, type Page } from '@playwright/test'
import { openSchedule, scheduleOf, standard } from './fixtures/hr-work-schedule'

/**
 * AUT-3042: a version that has not started yet can be edited and deleted; a start date more than
 * 12 months ahead is confirmed first. The server rules (409 codes) are covered by the API e2e.
 */
const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333'
const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockScheduleWrites(page: Page, planned: string[]) {
  const state = { planned: [...planned], deletes: [] as string[], posts: [] as unknown[], patches: [] as unknown[] }
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => {
    const request = route.request()
    if (new URL(request.url()).pathname.endsWith('/leave-preview')) {
      return route.fulfill(
        json(200, {
          applies: false,
          blocked: false,
          remainingBeforeMinutes: 12000,
          remainingAfterMinutes: 12000,
          averageBeforeMinutes: 462,
          averageAfterMinutes: 462,
        }),
      )
    }
    if (request.method() === 'DELETE') {
      const id = request.url().split('/').pop() ?? ''
      state.deletes.push(id)
      state.planned.splice(Number(id.replace('sched-planned-', '')), 1)
      return route.fulfill({ status: 204 })
    }
    if (request.method() === 'PATCH') {
      const patch = request.postDataJSON() as { effectiveFrom: string }
      state.patches.push(patch)
      const index = Number(request.url().split('/').pop()?.replace('sched-planned-', ''))
      state.planned[index] = patch.effectiveFrom
      return route.fulfill(json(200, scheduleOf(standard, state.planned).history[index + 1]))
    }
    if (request.method() === 'POST') {
      state.posts.push(request.postDataJSON())
      return route.fulfill(json(201, scheduleOf(standard).current))
    }
    return route.fulfill(json(200, scheduleOf(standard, state.planned)))
  })
  return state
}

test.describe('AUT-3042 planned work schedule versions', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a typo version 2062 exists THEN it is deleted after confirming and the list is empty (${width}px)`, async ({ page }, testInfo) => {
      const problems = await openSchedule(page, standard, width, ['2062-01-01'])
      const state = await mockScheduleWrites(page, ['2062-01-01'])

      const list = page.getByTestId('schedule-upcoming-versions')
      await expect(list).toContainText('01.01.2062')
      await list.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-work-schedule-planned-version-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await list.getByRole('button', { name: /löschen/ }).click()
      const dialog = page.getByTestId('schedule-delete-dialog')
      await expect(dialog).toContainText('01.01.2062')
      await testInfo.attach(`hr-work-schedule-delete-confirm-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Löschen' }).click()
      await expect(page.getByTestId('schedule-upcoming-versions')).toHaveCount(0)
      expect(state.deletes).toEqual(['sched-planned-0'])
      await testInfo.attach(`hr-work-schedule-version-deleted-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  for (const width of [375, 1280]) {
    test(`WHEN a planned version is edited THEN the panel opens with its date and the corrected date is saved (${width}px)`, async ({ page }, testInfo) => {
      const problems = await openSchedule(page, standard, width, ['2062-01-01'])
      const state = await mockScheduleWrites(page, ['2062-01-01'])
      const corrected = new Date(Date.now() + 90 * 86_400_000)
      const iso = corrected.toISOString().slice(0, 10)
      const [year, month, day] = iso.split('-')

      await page.getByTestId('schedule-upcoming-versions').getByRole('button', { name: /bearbeiten/ }).click()
      const panel = page.getByTestId('new-schedule-version')
      await expect(panel.getByLabel('Gültig ab')).toHaveValue('01.01.2062')
      await expect(panel.getByText('Standortzuweisung', { exact: true })).toBeVisible()
      await testInfo.attach(`hr-work-schedule-edit-planned-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await panel.getByLabel('Gültig ab').fill(`${day}.${month}.${year}`)
      await expect(panel.getByLabel('Gültig ab')).toHaveValue(`${day}.${month}.${year}`)
      await testInfo.attach(`hr-work-schedule-edit-planned-date-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await panel.getByRole('button', { name: 'Änderung speichern' }).click()
      await expect.poll(() => state.patches.length).toBe(1)
      expect(state.patches[0]).toMatchObject({ effectiveFrom: iso })
      expect(state.posts).toEqual([])
      await expect(page.getByTestId('new-schedule-version')).toHaveCount(0)
      const list = page.getByTestId('schedule-upcoming-versions')
      await expect(list).toContainText(`${day}.${month}.${year}`)
      await expect(list).not.toContainText('01.01.2062')
      await testInfo.attach(`hr-work-schedule-edit-planned-saved-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  test('WHEN a new version starts over 12 months ahead THEN the dialog asks before anything is saved (375px)', async ({ page }, testInfo) => {
    const problems = await openSchedule(page, standard, 375)
    const state = await mockScheduleWrites(page, [])
    const farYear = new Date().getFullYear() + 3

    await page.getByRole('button', { name: 'Neue Version' }).click()
    await page.getByLabel('Gültig ab').fill(`01.01.${farYear}`)
    await page.getByRole('button', { name: 'Version anlegen' }).click()

    const dialog = page.getByTestId('schedule-far-future-dialog')
    await expect(dialog).toContainText(`01.01.${farYear}`)
    expect(state.posts).toEqual([])
    await testInfo.attach('hr-work-schedule-far-future-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Datum stimmt' }).click()
    await expect.poll(() => state.posts.length).toBe(1)
    expect(problems).toEqual([])
  })
})
