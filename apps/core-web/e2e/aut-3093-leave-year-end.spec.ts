import { expect, test } from './fixtures/test'

import { AutoCorePage } from './pom/AutoCorePage'
import { json, mockBookablePreview, mockEmptyPlanner, mockHrLeave, trackErrors, type HrLeaveMockState } from './fixtures/hr-leave'

/** AUT-3093: the year-end dialog on a phone (new screen). Its behaviour is covered by component tests. */
test.use({ viewport: { width: 375, height: 812 } })

// The server decides what "today" means; the mocked years only have to fit each other.
const year = new Date().getUTCFullYear()

test('WHEN HR opens the year end THEN rests, proposals and possible expiry fit 375px', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' } satisfies HrLeaveMockState, 'team')
  await mockEmptyPlanner(page)
  await mockBookablePreview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/year-end'), (route) =>
    route.fulfill(
      json({
        fromYear: year,
        toYear: year + 1,
        currentYear: year,
        country: 'AT',
        employees: [
          {
            employeeId: 'e1',
            name: 'Lukas Hofer',
            averageWorkdayMinutes: 480,
            hasLogin: true,
            restMinutes: 11280,
            proposedMinutes: 11280,
            carryoverMinutes: 0,
            status: 'OPEN',
            lots: [
              { originYear: year - 2, minutes: 960, expiresOn: `${year}-12-31`, expiring: true, strikable: true },
              { originYear: year, minutes: 10320, expiresOn: `${year + 2}-12-31`, expiring: false, strikable: false },
            ],
            forfeitures: [],
            lastReminderAt: null,
          },
        ],
      }),
    ),
  )

  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByRole('button', { name: 'Jahreswechsel' }).click()

  const dialog = page.getByRole('dialog', { name: 'Jahreswechsel' })
  await expect(dialog.getByRole('textbox', { name: 'Übertrag in Tagen für Lukas Hofer' })).toHaveValue('23,5')
  await expect(dialog.getByText('Möglicher Verfall')).toBeVisible()
  const apply = dialog.getByRole('button', { name: 'Alle übernehmen' })
  await expect.poll(async () => Math.round((await apply.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await testInfo.attach('leave-year-end-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
