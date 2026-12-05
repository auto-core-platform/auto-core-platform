import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'

type Settings = {
  recommendationOverrides: Record<string, never>
  summerSwapMonth: number
  summerSwapDay: number
  winterSwapMonth: number
  winterSwapDay: number
  dueForSwapDays: number
  tyreQrScanEnabled: boolean
  tyrePrepareListEnabled: boolean
  tyreStorageReceiptEnabled: boolean
  prepareLeadWorkingDays: number
}

const initial: Settings = {
  recommendationOverrides: {},
  summerSwapMonth: 4,
  summerSwapDay: 1,
  winterSwapMonth: 10,
  winterSwapDay: 15,
  dueForSwapDays: 14,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: false,
  tyreStorageReceiptEnabled: false,
  prepareLeadWorkingDays: 1,
}

async function mockBootstrap(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockFinanceSettings()) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
}

async function mockSettings(page: Page) {
  const state = { settings: { ...initial }, puts: [] as Partial<Settings>[] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Partial<Settings>
      state.puts.push(body)
      state.settings = { ...state.settings, ...body }
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.settings) })
  })
  return state
}

async function setRole(page: Page, role: string) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
}

test.describe('Tyre storage settings (AUT-1138)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`Scenarios 1, 2, 5, 6: admin sees stored values, saves lead time 2 and QR-Scan at ${width}px`, async ({ page }, testInfo) => {
      await setRole(page, 'ADMIN')
      await mockBootstrap(page)
      const state = await mockSettings(page)
      await page.setViewportSize({ width, height })
      await page.goto('/settings/tyre-storage')

      const qr = page.getByRole('checkbox', { name: 'QR-Scan' })
      await expect(qr).toBeVisible()
      await expect(qr).not.toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'Einlagerungsschein' })).toBeDisabled()
      await expect(page.getByLabel('Vorlauf (Arbeitstage)')).toHaveValue('1')
      await expectNoOverflow(page)
      await attach(page, testInfo, `tyre-settings-stored-values-de-${width}`)

      await qr.click()
      await page.getByLabel('Vorlauf (Arbeitstage)').fill('2')
      await page.getByRole('button', { name: 'Speichern' }).click()
      await expect.poll(() => state.puts.length).toBe(1)
      expect(state.puts[0]).toMatchObject({ prepareLeadWorkingDays: 2, tyreQrScanEnabled: true })
      // Before any reload: the saved state is shown and the session query was invalidated (no full page load).
      await expect(page.getByText('Gespeichert')).toBeVisible()
      await expect(page.getByLabel('Vorlauf (Arbeitstage)')).toHaveValue('2')
      await expect(page.getByRole('checkbox', { name: 'QR-Scan' })).toBeChecked()
      await attach(page, testInfo, `tyre-settings-saved-no-reload-de-${width}`)

      await page.reload()
      await expect(page.getByLabel('Vorlauf (Arbeitstage)')).toHaveValue('2')
      await expect(page.getByRole('checkbox', { name: 'QR-Scan' })).toBeChecked()
      if (width === 375) {
        const box = await page.getByRole('checkbox', { name: 'QR-Scan' }).locator('xpath=..').boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      }
      await expectNoOverflow(page)
      await attach(page, testInfo, `tyre-settings-saved-reloaded-de-${width}`)
    })
  }

  test('Scenario 3: WHEN 0 or 11 is entered THEN inline validation blocks saving', async ({ page }, testInfo) => {
    await setRole(page, 'ADMIN')
    await mockBootstrap(page)
    const state = await mockSettings(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/tyre-storage')

    for (const value of ['0', '11']) {
      await page.getByLabel('Vorlauf (Arbeitstage)').fill(value)
      await expect(page.getByRole('alert')).toHaveText('Ungültiger Wert')
      await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    }
    await page.getByRole('button', { name: 'Speichern' }).scrollIntoViewIfNeeded()
    expect(state.puts).toHaveLength(0)
    await attach(page, testInfo, 'tyre-settings-lead-time-invalid-de-375')
  })

  test('Scenario 4: WHEN a mechanic opens the page THEN it is not offered', async ({ page }, testInfo) => {
    await setRole(page, 'TECH')
    await mockBootstrap(page)
    await mockSettings(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/tyre-storage')
    await expect(page.getByRole('heading', { name: deWorkshop.mechanic.accessDenied.title })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'QR-Scan' })).toHaveCount(0)
    await attach(page, testInfo, 'tyre-settings-mechanic-denied-de-375')
  })

  test('Scenario 4b: WHEN an advisor opens the page THEN it is offered and editable', async ({ page }, testInfo) => {
    await setRole(page, 'SALES')
    await mockBootstrap(page)
    await mockSettings(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/tyre-storage')
    await expect(page.getByRole('checkbox', { name: 'QR-Scan' })).toBeEnabled()
    await attach(page, testInfo, 'tyre-settings-advisor-de-375')
  })
})
