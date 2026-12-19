import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'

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

    test('signs with a full-width pad, sends name and PNG only, then opens the PDF', async ({ page }, testInfo) => {
      const captured = await setUp(page, true)

      if (viewport.width !== 1280) {
        await test.step('card shows Unterschreiben and Drucken after Einlagern, nothing on CHECK_OUT', async () => {
          await expect(page.getByTestId('tyre-receipt-card')).toBeVisible({ timeout: 20_000 })
          await expect(page.getByTestId('tyre-receipt-card-sign')).toBeVisible()
          await expect(page.getByTestId('tyre-receipt-card-print')).toBeVisible()
          await expect(page.getByTestId(`tyre-receipt-event-${CHECK_IN_ID}-print`)).toHaveCount(0)
          await expect(page.getByTestId(`tyre-receipt-event-${CHECK_OUT_ID}-actions`)).toHaveCount(0)
          await expectTargets(page, ['tyre-receipt-card-sign', 'tyre-receipt-card-print'])
          await expectNoPageScroll(page)
          await shot(page, testInfo, `einlagerungsschein-actions-de-${viewport.width}`)
        })
      }

      await test.step('sign with a full-width pad, send name and PNG only, open the PDF', async () => {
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
    })

    test('shows Unterschreiben / Drucken / PDF exactly once on the set detail page (AUT-2490)', async ({ page }, testInfo) => {
      await setUp(page, true)
      await expect(page.getByTestId('tyre-receipt-card')).toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('tyre-receipt-card-sign')).toHaveCount(1)
      await expect(page.getByTestId('tyre-receipt-card-print')).toHaveCount(1)
      await expect(page.locator('[data-testid^="tyre-receipt-event-"]')).toHaveCount(0)
      await expect(page.locator('[data-testid$="-sign"]')).toHaveCount(1)
      await expect(page.locator('[data-testid$="-print"]')).toHaveCount(1)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `einlagerungsschein-actions-once-de-${viewport.width}`)
    })

    if (viewport.width !== 1280) {
      test('TECH sees no receipt actions on the CHECK_IN event (AUT-2493)', async ({ page }, testInfo) => {
        await setUp(page, true, { role: 'TECH' })
        await expect(page.getByText('TS-000077').first()).toBeVisible({ timeout: 20_000 })
        await expect(page.getByTestId(`tyre-receipt-event-${CHECK_IN_ID}-actions`)).toHaveCount(0)
        await expect(page.getByTestId('tyre-receipt-card-sign')).toHaveCount(0)
        await expect(page.getByTestId('tyre-receipt-card-print')).toHaveCount(0)
        await shot(page, testInfo, `einlagerungsschein-tech-no-receipt-de-${viewport.width}`)
      })
    }
  })
}
