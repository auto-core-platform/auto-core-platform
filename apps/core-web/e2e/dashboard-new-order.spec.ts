import { test, expect, type Page } from '@playwright/test'
import { collectBrowserErrors, mockWorkshopKpiApi } from './fixtures/workshop-kpi'
import { openPalette } from './utils/palette'

/** AUT-2498: "Neuer Auftrag" is one click away on the dashboard and in Cmd+K, only for members who may create work orders. All API calls are mocked. */

const CAN_CREATE = ['workshop.order.create', 'workshop.order.read']
const CANNOT_CREATE = ['workshop.order.read', 'finance.invoice.read']

async function openDashboard(page: Page, width: number, permissions: string[]) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), permissions)
  await mockWorkshopKpiApi(page, [])
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
}

for (const width of [1280, 375]) {
  test(`WHEN a service advisor opens the dashboard at ${width}px THEN "Neuer Auftrag" is shown whole and opens the intake`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await openDashboard(page, width, CAN_CREATE)

    const action = page.getByRole('link', { name: 'Neuer Auftrag' })
    await expect(action).toBeVisible()
    const box = await action.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await testInfo.attach(`dashboard-new-order-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await action.click()
    await expect(page).toHaveURL(/\/workshop\/intake$/)
    expect(errors).toEqual([])
  })
}

test('WHEN the service advisor types "Neuer Auftrag" in Cmd+K THEN the same intake opens as from the dashboard', async ({ page }, testInfo) => {
  await openDashboard(page, 1280, CAN_CREATE)
  const dashboardHref = await page.getByRole('link', { name: 'Neuer Auftrag' }).getAttribute('href')

  const input = await openPalette(page)
  await input.fill('Neuer Auftrag')
  const option = page.getByRole('option', { name: /Neuer Auftrag/ }).first()
  await expect(option).toBeVisible()
  await testInfo.attach('palette-new-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await option.click()

  await expect(page).toHaveURL(new RegExp(`${dashboardHref}$`))
})

test('WHEN the role may not create work orders THEN neither the dashboard nor Cmd+K offers "Neuer Auftrag"', async ({ page }, testInfo) => {
  await openDashboard(page, 1280, CANNOT_CREATE)

  await expect(page.getByRole('link', { name: 'Neuer Auftrag' })).toHaveCount(0)
  const input = await openPalette(page)
  await input.fill('Neuer Auftrag')
  // The entry's name holds label and description, so match as a pattern; a positive control exists in the Cmd+K test above.
  await expect(page.getByRole('option', { name: /Neuer Auftrag/ })).toHaveCount(0)
  await expect(page.getByText('Annahme für einen neuen Werkstattauftrag öffnen.')).toHaveCount(0)
  await testInfo.attach('palette-no-new-order-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')
  await testInfo.attach('dashboard-no-new-order-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
