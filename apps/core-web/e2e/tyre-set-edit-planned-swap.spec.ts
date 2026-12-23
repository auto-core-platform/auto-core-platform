import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

const SET_ID = '41570000-0000-4000-8000-000000000001'
const FORM = deInventory.tyreStorage.form

function makeSet(plannedSwapOn: string | null) {
  return {
    id: SET_ID,
    number: 'TS-000035',
    customerId: '41570000-0000-4000-8000-000000000002',
    vehicleId: '41570000-0000-4000-8000-000000000003',
    siteId: 'e2e-site-1',
    locationId: '41570000-0000-4000-8000-000000000004',
    locationCode: 'R1',
    label: 'Sommer 18"',
    season: 'SUMMER',
    tyreCount: 4,
    rimType: 'ALLOY',
    brand: null,
    model: null,
    dimension: '225/45 R18',
    dotCodes: [],
    treadDepthMm: null,
    conditionNotes: null,
    status: 'IN_STORAGE',
    storedSince: '2026-12-20',
    plannedSwapOn,
    binLabel: 'A1',
    customerName: 'Demo Kunde',
    vehiclePlate: 'W-SWAP-35',
    events: [],
  }
}

async function mockDetailPage(page: Page, { failPastDate = false, rimType = 'ALLOY' as string | null } = {}) {
  let current = { ...makeSet('2027-10-01'), rimType }
  const patches: Array<Record<string, unknown>> = []

  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'ADMIN')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })

  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

    if (path === `/api/tyre-sets/${SET_ID}` && method === 'GET') {
      return json(current)
    }
    if (path === `/api/tyre-sets/${SET_ID}` && method === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      if (failPastDate) {
        return json({ statusCode: 400, code: 'TYRE_SET_SWAP_DATE_PAST', message: 'Past date' }, 400)
      }
      current = {
        ...makeSet((body.plannedSwapOn as string | null) ?? current.plannedSwapOn),
        rimType: (body.rimType as string | undefined) ?? current.rimType,
      }
      return json(current)
    }
    if (path === '/api/tyre-storage/settings') {
      return json({
        summerSwapMonth: 3,
        summerSwapDay: 1,
        winterSwapMonth: 10,
        winterSwapDay: 1,
        dueForSwapDays: 30,
      })
    }
    if (path === '/api/inventory/locations') return json([])
    if (path === '/api/me/sites') return json([{ id: 'e2e-site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }])
    if (path === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    return json({ data: [] })
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return { patches }
}

test.describe('AUT-4157 Geplanter Wechsel in Reifensatz bearbeiten', () => {
  test('WHEN editing plannedSwapOn in Reifensatz bearbeiten at 375px and 1280px THEN it saves and updates the detail page', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    const { patches } = await mockDetailPage(page)

    await page.setViewportSize({ width: 375, height: 812 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, 'Sommer 18"').navigate(`/workshop/tyre-storage/${SET_ID}`)
    await ready

    await page.getByRole('button', { name: deInventory.actions.edit, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: FORM.editTitle })
    await expect(dialog).toBeVisible()

    const swapInput = dialog.getByLabel(FORM.plannedSwapOn)
    await expect(swapInput).toHaveValue('01.10.2027')
    expect((await swapInput.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)

    await swapInput.fill('01.03.2027')
    await expect(swapInput).toHaveValue('01.03.2027')
    await testInfo.attach('tyre-set-edit-planned-swap-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 1280, height: 900 })
    await dialog.getByRole('button', { name: deCommon.actions.save, exact: true }).click()
    await expect(page.getByText(FORM.success)).toBeVisible()
    await expect(dialog).not.toBeVisible()
    expect(patches).toEqual([{ label: 'Sommer 18"', season: 'SUMMER', plannedSwapOn: '2027-03-01' }])
    await expect(page.getByText('01.03.2027')).toBeVisible()

    await testInfo.attach('tyre-set-edit-planned-swap-saved-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN saving a past plannedSwapOn THEN the backend error is shown and dialog stays open', async ({ page }, testInfo) => {
    await mockDetailPage(page, { failPastDate: true })

    await page.setViewportSize({ width: 1280, height: 900 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, 'Sommer 18"').navigate(`/workshop/tyre-storage/${SET_ID}`)
    await ready

    await page.getByRole('button', { name: deInventory.actions.edit, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: FORM.editTitle })
    await expect(dialog).toBeVisible()

    const swapInput = dialog.getByLabel(FORM.plannedSwapOn)
    await swapInput.fill('01.01.2020')
    await dialog.getByRole('button', { name: deCommon.actions.save, exact: true }).click()

    await expect(page.getByText(deErrors.codes.TYRE_SET_SWAP_DATE_PAST)).toBeVisible()
    await expect(dialog).toBeVisible()
    await testInfo.attach('tyre-set-edit-planned-swap-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-4164 Felge in Reifensatz bearbeiten und auf der Satzseite', () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
    test(`WHEN nobody said the rim type THEN the set page says nicht angegeben until it is chosen in Bearbeiten (${viewport.width})`, async ({ page }, testInfo) => {
      const errors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text())
      })
      const { patches } = await mockDetailPage(page, { rimType: null })
      await page.setViewportSize(viewport)
      const ready = waitForDeNamespace(page, 'inventory', 1000)
      await new AutoCorePage(page, 'Sommer 18"').navigate(`/workshop/tyre-storage/${SET_ID}`)
      await ready

      const unknown = page.getByText(deInventory.tyreStorage.detail.rimType.UNKNOWN, { exact: true })
      await expect(unknown).toBeVisible()
      await unknown.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4164-set-page-rim-not-stated-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: deInventory.actions.edit, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: FORM.editTitle })
      const rim = dialog.getByRole('group', { name: deInventory.tyreStorage.detail.recorded.rim })
      await expect(rim.getByRole('radio', { checked: true })).toHaveCount(0)
      const tyresOnly = rim.getByText(deInventory.tyreStorage.detail.rimType.NONE)
      expect((await tyresOnly.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await tyresOnly.click()
      await testInfo.attach(`aut-4164-edit-dialog-rim-picked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: deCommon.actions.save, exact: true }).click()

      await expect(dialog).not.toBeVisible()
      expect(patches).toEqual([{ label: 'Sommer 18"', season: 'SUMMER', rimType: 'NONE' }])
      const saved = page.getByText(deInventory.tyreStorage.detail.rimType.NONE, { exact: true })
      await expect(saved).toBeVisible()
      await saved.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4164-set-page-rim-saved-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }
})
