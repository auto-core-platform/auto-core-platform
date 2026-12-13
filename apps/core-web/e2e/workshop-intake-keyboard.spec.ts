import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockListResponse } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const vehicle = (id: string, plate: string) => ({
  id, year: 2020, make: 'Skoda', model: 'Octavia', vin: `TMBJJ7NE0L${id.padStart(7, '0')}`, plate,
  customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', block_level: 'NONE' },
})

async function openIntake(page: Page, vehicles: unknown[]) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
  await mockJson(page, '/api/workshop/search', { data: { vehicles, customers: [] } })
  await mockJson(page, '/api/vehicles/veh-1', vehicle('veh-1', 'W-12345AB'))
  await mockJson(page, '/api/vehicles/veh-2', vehicle('veh-2', 'W-22222CD'))
  await mockJson(page, '/api/customers/cus-1', { id: 'cus-1', phone: null })
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await mockJson(page, '/api/vehicles/veh-2/notices', { data: [], open_count: 0 })
  await mockEmptyLastOdometer(page)
  await new AutoCorePage(page, '').navigate('/workshop/intake')
}

test.describe('AUT-1965: Tastaturfluss der Annahme', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('search field is focused on open and Enter on one hit opens Service starten', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, [vehicle('veh-1', 'W-12345AB')])
    const search = page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder)
    await expect(search).toBeFocused()
    await testInfo.attach('intake-search-focused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.type('W-12345AB')
    await expect(page.getByRole('button', { name: deWorkshop.intakeDashboard.startService })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: deWorkshop.orderIntake.title })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-enter-one-hit-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('arrow keys pick among several hits and Enter opens the picked one', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, [vehicle('veh-1', 'W-12345AB'), vehicle('veh-2', 'W-22222CD')])
    await page.keyboard.type('Skoda')
    await expect(page.getByRole('button', { name: deWorkshop.intakeDashboard.startService })).toHaveCount(2)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[aria-current="true"]')).toContainText('W-22222CD')
    await testInfo.attach('intake-arrow-second-hit-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: deWorkshop.orderIntake.title })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
  })

  test('Enter without hits opens no dialog', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, [])
    await page.keyboard.type('zzzz')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-enter-no-hit-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
