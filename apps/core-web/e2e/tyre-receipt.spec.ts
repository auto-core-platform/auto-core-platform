import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import { DE_STATUS } from './helpers/de-enums'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }

const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'
const CHECK_IN_ID = '7b1d0c52-8a4e-4f3b-9d6a-1e2f3a4b5c6d'
const CHECK_OUT_ID = '9c2e1d63-9b5f-4a4c-8e7b-2f3a4b5c6d7e'

const tyreSet = {
  id: SET_ID,
  number: 'TS-000077',
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  status: 'IN_STORAGE',
  storedSince: '2026-01-01',
  binLabel: 'R3-F2-07',
  customerName: 'Demo Kunde',
  vehiclePlate: 'W-TEST-1',
  events: [
    { id: CHECK_IN_ID, eventType: 'CHECK_IN', occurredAt: '2026-01-01T08:00:00.000Z' },
    { id: CHECK_OUT_ID, eventType: 'CHECK_OUT', occurredAt: '2026-01-02T08:00:00.000Z' },
  ],
}

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

const readyReceipt = { eventId: CHECK_IN_ID, receiptNo: 'R-77', status: 'READY', sha256: 'abc', generatedAt: '2026-01-01T08:01:00.000Z', legalVersion: 'tyre-storage-receipt-v1.0', signed: false }

type Captured = { signatureBody: string | null; generateCalls: number; opened: string[] }

type SetUpOptions = { role?: 'TECH'; failGenerate?: boolean }

async function setUp(page: Page, flag: boolean, options: SetUpOptions = {}): Promise<Captured> {
  const captured: Captured = { signatureBody: null, generateCalls: 0, opened: [] }
  await page.addInitScript(([enabled, role]) => {
    window.localStorage.setItem('e2e-tyre-storage-receipt-enabled', String(enabled))
    if (role) window.localStorage.setItem('e2e-active-role', role)
    ;(window as unknown as { __opened: string[] }).__opened = []
    window.open = (url) => {
      ;(window as unknown as { __opened: string[] }).__opened.push(String(url))
      return {} as Window
    }
  }, [flag, options.role ?? null] as const)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}`), (route) => route.fulfill({ json: tyreSet }))
  const receiptPath = `/api/tyre-sets/${SET_ID}/events/${CHECK_IN_ID}/receipt`
  await page.route(AutoCorePage.apiRouteMatcher(receiptPath), async (route) => {
    if (route.request().method() === 'POST') {
      captured.generateCalls += 1
      if (options.failGenerate) {
        await route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } })
        return
      }
      await route.fulfill({ json: readyReceipt })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 receipt' })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${receiptPath}/signature`), async (route) => {
    captured.signatureBody = route.request().postData()
    await route.fulfill({ json: { eventId: CHECK_IN_ID, signed: true, signedAt: '2026-01-01T08:00:30.000Z', acknowledgementVersion: 'tyre-storage-receipt-ack-v1.0' } })
  })
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${SET_ID}`)
  await waitForDeNamespace(page, 'inventory')
  return captured
}

async function expectTargets(page: Page, testIds: string[]) {
  for (const id of testIds) {
    const box = await page.getByTestId(id).boundingBox()
    expect(box?.height ?? 0, id).toBeGreaterThanOrEqual(44)
  }
}

/** Full page, so the card and the Ereignisverlauf below it are both in the image. */
async function shot(page: Page, testInfo: TestInfo, name: string, fullPage = true) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage }), contentType: 'image/png' })
}

for (const viewport of VIEWPORTS) {
  test.describe(`Einlagerungsschein ${viewport.width}px`, () => {
    test.use({ viewport })

    test('shows Unterschreiben and Drucken after Einlagern, nothing on CHECK_OUT', async ({ page }, testInfo) => {
      await setUp(page, true)
      await expect(page.getByTestId('tyre-receipt-card')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('tyre-receipt-card-sign')).toBeVisible()
      await expect(page.getByTestId('tyre-receipt-card-print')).toBeVisible()
      await expect(page.getByTestId(`tyre-receipt-event-${CHECK_IN_ID}-print`)).toBeVisible()
      await expect(page.getByTestId(`tyre-receipt-event-${CHECK_OUT_ID}-actions`)).toHaveCount(0)
      await expectTargets(page, ['tyre-receipt-card-sign', 'tyre-receipt-card-print'])
      await expectNoPageScroll(page)
      await shot(page, testInfo, `einlagerungsschein-actions-de-${viewport.width}`)
    })

    test('signs with a full-width pad, sends name and PNG only, then opens the PDF', async ({ page }, testInfo) => {
      const captured = await setUp(page, true)
      await page.getByTestId('tyre-receipt-card-sign').click()
      const sheet = page.getByTestId('tyre-receipt-sheet')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByTestId('signature-legal-text')).toContainText('Text v1.0')
      const canvas = sheet.getByTestId('check-in-signature-canvas')
      const sheetBox = await sheet.boundingBox()
      const canvasBox = await canvas.boundingBox()
      expect(canvasBox!.width).toBeGreaterThan(sheetBox!.width * 0.75)
      await expectTargets(page, ['tyre-receipt-sign-save'])
      await expectNoPageScroll(page)
      await sheet.getByTestId('check-in-signed-by-name').fill('Max Muster')
      await page.mouse.move(canvasBox!.x + 30, canvasBox!.y + 40)
      await page.mouse.down()
      await page.mouse.move(canvasBox!.x + 120, canvasBox!.y + 90, { steps: 6 })
      await page.mouse.up()
      await shot(page, testInfo, `einlagerungsschein-sign-sheet-de-${viewport.width}`, false)
      await page.getByTestId('tyre-receipt-sign-save').click()
      await expect(sheet).toHaveCount(0)
      expect(captured.signatureBody).toContain('name="signerName"')
      expect(captured.signatureBody).toContain('name="signature"')
      expect(captured.signatureBody).toContain('image/png')
      expect(captured.signatureBody).not.toMatch(/stroke|points/i)

      await page.getByTestId('tyre-receipt-card-print').click()
      await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(1)
      expect(captured.generateCalls).toBe(1)
      await expect(page.getByTestId('tyre-receipt-card-sign')).toHaveCount(0)
      await shot(page, testInfo, `einlagerungsschein-ready-de-${viewport.width}`)
    })

    test('offers Erneut erzeugen when generating fails and the set stays eingelagert', async ({ page }, testInfo) => {
      await setUp(page, true, { failGenerate: true })
      await page.getByTestId('tyre-receipt-card-print').click()
      const card = page.getByTestId('tyre-receipt-card')
      await expect(card.getByRole('button', { name: 'Erneut erzeugen' })).toBeVisible()
      await expect(card.getByRole('alert')).toBeVisible()
      await expect(page.getByText(DE_STATUS.IN_STORAGE, { exact: true }).first()).toBeVisible()
      await expectNoPageScroll(page)
      await shot(page, testInfo, `einlagerungsschein-generate-failed-de-${viewport.width}`)
    })

    test('TECH sees only Drucken / PDF on the CHECK_IN event', async ({ page }, testInfo) => {
      await setUp(page, true, { role: 'TECH' })
      const row = page.getByTestId(`tyre-receipt-event-${CHECK_IN_ID}-actions`)
      await expect(row).toBeVisible({ timeout: 20_000 })
      await expect(row.getByRole('button', { name: 'Drucken / PDF' })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Unterschreiben' })).toHaveCount(0)
      await expect(page.getByTestId('tyre-receipt-card-sign')).toHaveCount(0)
      await row.scrollIntoViewIfNeeded()
      await shot(page, testInfo, `einlagerungsschein-tech-reprint-only-de-${viewport.width}`)
    })

    test('Cmd+K offers Einlagerungsschein drucken and unterschreiben', async ({ page }, testInfo) => {
      await setUp(page, true)
      await expect(page.getByTestId('tyre-receipt-card')).toBeVisible({ timeout: 20_000 })
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
      await expect(input).toBeVisible()
      await input.fill('Einlagerungsschein')
      await expect(page.getByRole('option', { name: /Einlagerungsschein drucken/ })).toBeVisible()
      await expect(page.getByRole('option', { name: /Einlagerungsschein unterschreiben/ })).toBeVisible()
      await shot(page, testInfo, `einlagerungsschein-cmdk-de-${viewport.width}`, false)
    })

    test('shows no receipt actions with the flag off', async ({ page }, testInfo) => {
      await setUp(page, false)
      await expect(page.getByRole('heading', { name: tyreSet.label })).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('tyre-receipt-card')).toHaveCount(0)
      await expect(page.getByTestId(`tyre-receipt-event-${CHECK_IN_ID}-actions`)).toHaveCount(0)
      await shot(page, testInfo, `einlagerungsschein-flag-off-de-${viewport.width}`)
    })
  })
}
