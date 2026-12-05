import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { waitForDeNamespace } from './helpers/wait-for-i18n'

const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'
const SET_PATH = `/workshop/tyre-storage/${SET_ID}`

const tyreSet = {
  id: SET_ID,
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
  events: [],
}

const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
] as const

async function enableScan(page: Page, enabled = true) {
  await page.addInitScript((value) => {
    window.localStorage.setItem('e2e-tyre-qr-scan-enabled', String(value))
  }, enabled)
}

async function mockTyreRoutes(page: Page, siteId = 'e2e-site-id') {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}`), (route) => route.fulfill({ json: tyreSet }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/resolve'), (route) =>
    route.fulfill({ json: { id: SET_ID, siteId, siteName: 'Filiale Wien' } }),
  )
  await mockCursorList(page, { path: '/api/tyre-sets', rows: [tyreSet] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill({ json: { data: [] } }))
}

/** Camera permission denied, so the manual code field is the way in. */
async function denyCamera(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })) },
    })
  })
}

test.describe('Tyre label scan (AUT-1136)', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the camera is denied THEN the manual code opens the set (${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await enableScan(page)
      await denyCamera(page)
      await mockTyreRoutes(page)
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
      await waitForDeNamespace(page, 'inventory')

      const scan = page.getByRole('button', { name: 'Reifenetikett scannen' })
      await expect(scan).toBeVisible()
      expect((await scan.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await scan.click()

      const code = page.getByLabel('Code', { exact: true })
      await expect(code).toBeVisible()
      await expect(page.getByText('Kein Kamerazugriff. Code eingeben.')).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`tyre-scan-camera-denied-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await code.fill('3F2A9C1E')
      await page.getByRole('button', { name: 'Öffnen' }).click()
      await expect(page).toHaveURL(new RegExp(`${SET_PATH}$`))
      await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()
      await testInfo.attach(`tyre-scan-opened-set-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the set is on another accessible site THEN the prompt shows and the site stays until confirmed', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enableScan(page)
    await denyCamera(page)
    await mockTyreRoutes(page, 'site-2')
    let switched = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
      switched = true
      await route.fulfill({ json: { siteId: 'site-2' } })
    })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')

    await page.getByRole('button', { name: 'Reifenetikett scannen' }).click()
    await page.getByLabel('Code', { exact: true }).fill('3F2A9C1E')
    await page.getByRole('button', { name: 'Öffnen' }).click()

    await expect(page.getByText('Standort wechseln?').first()).toBeVisible()
    expect(switched).toBe(false)
    await expect(page).not.toHaveURL(new RegExp(SET_ID))
    await testInfo.attach('tyre-scan-site-prompt-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the flag is off THEN the list has no scan button', async ({ page }, testInfo) => {
    await enableScan(page, false)
    await mockTyreRoutes(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')

    await expect(page.getByRole('heading', { level: 1, name: 'Reifenlager' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reifenetikett scannen' })).toHaveCount(0)
    await testInfo.attach('tyre-scan-flag-off-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the sheet needs the fallback decoder THEN the wasm loads from our own origin only', async ({ page }, testInfo) => {
    await enableScan(page)
    await mockTyreRoutes(page)
    await page.addInitScript(() => {
      // Force the zxing-wasm ponyfill path and a camera that streams a blank canvas.
      Reflect.deleteProperty(window, 'BarcodeDetector')
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 240
      const context = canvas.getContext('2d')
      let shade = 0
      window.setInterval(() => {
        shade = (shade + 40) % 255
        if (context) {
          context.fillStyle = `rgb(${shade},${shade},${shade})`
          context.fillRect(0, 0, 320, 240)
        }
      }, 50)
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: () => Promise.resolve(canvas.captureStream()) },
      })
    })
    const wasmRequests: string[] = []
    const foreign: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('.wasm')) wasmRequests.push(request.url())
      if (url.origin !== new URL(page.url() === 'about:blank' ? 'http://localhost' : page.url()).origin && /jsdelivr|unpkg|cdnjs/.test(url.host)) {
        foreign.push(request.url())
      }
    })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    expect(wasmRequests, 'no wasm before the sheet opens').toEqual([])

    await page.getByRole('button', { name: 'Reifenetikett scannen' }).click()
    await expect.poll(() => wasmRequests.length).toBeGreaterThan(0)

    const origin = new URL(page.url()).origin
    expect(wasmRequests.every((url) => new URL(url).origin === origin)).toBe(true)
    expect(foreign).toEqual([])
    await testInfo.attach('tyre-scan-camera-sheet-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN login ran with a remembered label URL THEN the user lands on that set', async ({ page }, testInfo) => {
    // The signed-out redirect that stores the label URL is covered in login-smoke.spec.ts (dev server, real auth path).
    await enableScan(page)
    await mockTyreRoutes(page)
    await page.goto('/')
    await page.evaluate((path) => {
      history.replaceState({ usr: { from: { pathname: path } }, key: 'label', idx: 0 }, '', '/login')
    }, SET_PATH)
    await page.reload()

    await expect(page).toHaveURL(new RegExp(`${SET_PATH}$`))
    await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()
    await testInfo.attach('tyre-scan-after-login-set-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the label is printed with the flag on THEN the A6 label shows the QR and the 8-character code', async ({ page }, testInfo) => {
    await enableScan(page)
    await mockTyreRoutes(page)
    await new AutoCorePage(page, 'Reifenlager').navigate(SET_PATH)
    await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()

    await page.emulateMedia({ media: 'print' })

    await expect(page.getByTestId('tyre-label-qr')).toBeVisible()
    await expect(page.getByTestId('tyre-label-code')).toHaveText('3F2A9C1E')
    await testInfo.attach('tyre-label-qr-a6-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const viewport of VIEWPORTS) {
    test(`WHEN Cmd+K "Reifenetikett scannen" is chosen THEN the sheet opens (${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await enableScan(page)
      await denyCamera(page)
      await mockTyreRoutes(page)
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
      await waitForDeNamespace(page, 'inventory')

      await page.keyboard.press('Control+k')
      await page.getByRole('option', { name: /Reifenetikett scannen/ }).click()

      await expect(page.getByLabel('Code', { exact: true })).toBeVisible()
      await testInfo.attach(`tyre-scan-cmdk-sheet-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN a wedge scanner types the code in the plate search THEN the set opens (${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await enableScan(page)
      await denyCamera(page)
      await mockTyreRoutes(page)
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
      await waitForDeNamespace(page, 'inventory')

      const search = page.getByPlaceholder(/Kennz/)
      await search.fill(`https://app.example${SET_PATH}`)
      await search.press('Enter')

      await expect(page).toHaveURL(new RegExp(`${SET_PATH}$`))
      await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()
      await testInfo.attach(`tyre-scan-plate-search-opened-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN a wedge scanner types the code in Cmd+K THEN the set opens (${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await enableScan(page)
      await denyCamera(page)
      await mockTyreRoutes(page)
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
      await waitForDeNamespace(page, 'inventory')

      await page.keyboard.press('Control+k')
      const input = page.getByRole('dialog').getByRole('combobox').first()
      await input.fill('3F2A9C1E')
      await input.press('Enter')

      await expect(page).toHaveURL(new RegExp(`${SET_PATH}$`))
      await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()
      await testInfo.attach(`tyre-scan-cmdk-opened-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
