import { expect, test, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse, createMockVehicleListItem, createMockVehicleStockRow } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const VEHICLE_ID = 'photo-vehicle-001'
const PURCHASE_ID = 'purchase-received-001'
const VIEWPORTS = [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 900 },
] as const
const COLORS = ['#b91c1c', '#1d4ed8', '#15803d', '#a16207']

type Photo = { id: string; isCover: boolean; color: string }
type State = { photos: Photo[]; listingIds: string[]; revision: number; reorders: string[][]; deleted: string[] }

const photo = (n: number, isCover = false): Photo => ({ id: `ph-${n}`, isCover, color: COLORS[n - 1] })

const file = (name: string) => ({ name, mimeType: name.endsWith('.heic') ? 'image/heic' : 'image/jpeg', buffer: Buffer.from(name) })

const dto = (row: Photo, sortOrder: number) => ({ id: row.id, vehicleId: VEHICLE_ID, isCover: row.isCover, sortOrder, width: 1600, height: 1200 })

/** A distinct coloured tile per photo, so a screenshot shows which one is the cover. */
const image = (color: string, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${color}"/><text x="160" y="145" font-size="72" text-anchor="middle" fill="#fff">${label}</text></svg>`

function listing(state: State) {
  return {
    id: 'listing-1',
    vehicle_id: VEHICLE_ID,
    stock_purchase_id: PURCHASE_ID,
    listing_ref: 'L0123456789abcdef',
    revision: state.revision,
    description: 'Synthetic used vehicle listing.',
    description_language: 'DE',
    price_display: {},
    photos: state.listingIds.map((media_id, sort_order) => ({ media_id, sort_order })),
    channels: [],
  }
}

/** Like the API: the gallery takes the given order and its first photo is the only cover. */
function arrange(state: State, ids: string[]) {
  state.photos = ids.map((id, index) => ({ ...state.photos.find((row) => row.id === id)!, isCover: index === 0 }))
}

async function handlePhotos(route: Route, state: State) {
  const method = route.request().method()
  const [, photoId, action] = new URL(route.request().url()).pathname.split(/\/photos/)[1].split('/').concat('', '').slice(0, 3)
  const found = state.photos.find((row) => row.id === photoId)
  if (action === 'content' && found) {
    return route.fulfill({ contentType: 'image/svg+xml', body: image(found.color, found.id.slice(3)) })
  }
  if (action === 'set-cover') {
    arrange(state, [photoId, ...state.photos.map((row) => row.id).filter((id) => id !== photoId)])
    return route.fulfill({ json: {} })
  }
  if (photoId === 'reorder') {
    const { mediaIds } = route.request().postDataJSON() as { mediaIds: string[] }
    state.reorders.push(mediaIds)
    arrange(state, mediaIds)
    return route.fulfill({ json: [] })
  }
  if (method === 'DELETE') {
    state.deleted.push(photoId)
    arrange(state, state.photos.map((row) => row.id).filter((id) => id !== photoId))
    state.listingIds = state.listingIds.filter((id) => id !== photoId)
    state.revision += 1
    return route.fulfill({ status: 204 })
  }
  if (method === 'POST') {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? ''
    if (body.includes('filename="kaputt.jpg"')) {
      return route.fulfill({ status: 400, json: { code: 'VEHICLE_PHOTO_UNREADABLE', message: 'Vehicle photo could not be read.' } })
    }
    const next = photo(state.photos.length + 1, state.photos.length === 0)
    state.photos.push(next)
    return route.fulfill({ status: 201, json: dto(next, state.photos.length - 1) })
  }
  return route.fulfill({ json: state.photos.map(dto) })
}

async function mockStock(page: Page, initial: Photo[] = [], role?: string) {
  const state: State = { photos: initial, listingIds: [], revision: 1, reorders: [], deleted: [] }
  if (role) await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  await ensureDefaultScopeContextHandshake(page)
  const row = createMockVehicleStockRow({ id: VEHICLE_ID })
  const match = (path: string) => AutoCorePage.apiRouteMatcher(path)
  const quiet: Array<[string, unknown]> = [
    ['/api/me/sites', [{ id: 'site-1', code: 'MAIN', name: 'Main site', legalEntityId: 'entity-1', legalEntityName: 'Synthetic Motors GmbH' }]],
    ['/api/saved-views', []],
    ['/api/vehicle-equipment-options', { data: [] }],
    [`/api/vehicle-stock/${VEHICLE_ID}/test-drives`, { data: [] }],
    [`/api/vehicle-stock/${VEHICLE_ID}/equipment`, { stock_purchase_id: PURCHASE_ID, selections: [], free_text_items: [] }],
    [`/api/vehicle-stock/${VEHICLE_ID}/listing/export/validate`, { channels: [] }],
  ]
  for (const [path, json] of quiet) await page.route(match(path), (route) => route.fulfill({ json }))
  await page.route(match('/api/vehicle-stock'), (route) =>
    route.fulfill({ json: createMockListResponse([{ ...row, cover_photo_id: state.photos.find((p) => p.isCover)?.id ?? null }]) }),
  )
  await page.route(match(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    route.fulfill({
      json: {
        ...row,
        ledger_entries: [],
        purchases: [{ id: PURCHASE_ID, purchase_number: 'VP-100', status: 'RECEIVED' }],
        sales: [],
        workshop_orders: [],
      },
    }),
  )
  await page.route(match(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { photo_ids?: string[] }
      state.listingIds = body.photo_ids ?? state.listingIds
      state.revision += 1
    }
    return route.fulfill({ json: listing(state) })
  })
  await page.route(
    (url) => url.pathname.includes(`/api/vehicle-stock/${VEHICLE_ID}/photos`),
    (route) => handlePhotos(route, state),
  )
  return state
}

async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
}

for (const viewport of VIEWPORTS) {
  test.describe(`Vehicle photos at ${viewport.name}px (AUT-3606)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test(`uploads three photos, sets the cover and shows it in the listing preview (${viewport.name})`, async ({ page }, testInfo) => {
      const state = await mockStock(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}/listing`)
      await expect(page.getByText('Noch keine Fahrzeugfotos vorhanden.')).toBeVisible()
      const zone = page.getByTestId('photo-drop-zone')
      await expect(zone).toContainText('Fotos hierher ziehen oder auswählen')
      await zone.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-photos-editor-empty-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      const chooser = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: 'Fotos auswählen' }).click()
      await (await chooser).setFiles([file('front.jpg'), file('heck.jpg'), file('innen.heic')])

      await expect.poll(() => state.listingIds).toEqual(['ph-1', 'ph-2', 'ph-3'])
      await expect(page.getByText('innen.heic: fertig')).toBeVisible()
      await page.getByRole('button', { name: 'Foto 3 als Titelbild' }).click()
      await expect.poll(() => state.listingIds).toEqual(['ph-3', 'ph-1', 'ph-2'])

      await expect(page.getByText('3 Fotos im Inserat')).toBeVisible()
      const preview = page.getByRole('img', { name: 'Titelbild des Inserats' })
      await expect(preview).toBeVisible()
      await expectNoHorizontalScroll(page)
      await preview.scrollIntoViewIfNeeded()
      await testInfo.attach(`vehicle-photos-editor-cover-preview-de-${viewport.name}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })

    test(`shows the reason per failed photo and uploads the others (${viewport.name})`, async ({ page }, testInfo) => {
      const state = await mockStock(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      await page.getByTestId('photo-file-input').setInputFiles([file('front.jpg'), file('kaputt.jpg'), file('heck.jpg')])

      await expect(page.getByText('kaputt.jpg: fehlgeschlagen – Das Foto ist beschädigt und kann nicht gelesen werden.')).toBeVisible()
      await expect(page.getByText('heck.jpg: fertig')).toBeVisible()
      expect(state.photos).toHaveLength(2)
      const panel = page.getByTestId('vehicle-photo-panel')
      await expect(panel.getByRole('img')).toHaveCount(2)

      const dropped = await page.evaluateHandle(() => {
        const transfer = new DataTransfer()
        transfer.items.add(new File(['x'], 'gezogen.jpg', { type: 'image/jpeg' }))
        return transfer
      })
      await page.getByTestId('photo-drop-zone').dispatchEvent('drop', { dataTransfer: dropped })
      await expect(page.getByText('gezogen.jpg: fertig')).toBeVisible()
      await expect(panel.getByRole('img')).toHaveCount(3)
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`vehicle-photos-upload-error-de-${viewport.name}`, { body: await panel.screenshot(), contentType: 'image/png' })
    })

    test(`sorts photos and deletes one only after confirming (${viewport.name})`, async ({ page }, testInfo) => {
      const state = await mockStock(page, [photo(1, true), photo(2), photo(3)])
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      const panel = page.getByTestId('vehicle-photo-panel')

      await panel.getByRole('button', { name: 'Foto 2 nach vorne' }).click()
      await expect.poll(() => state.reorders.at(-1)).toEqual(['ph-2', 'ph-1', 'ph-3'])
      await expect(panel.getByRole('button', { name: 'Foto 1 nach vorne' })).toBeDisabled()
      const tiles = panel.getByRole('listitem')
      await expect(tiles.nth(0).getByText('Titelbild', { exact: true })).toBeVisible()
      await expect(tiles.nth(1).getByText('Titelbild', { exact: true })).toHaveCount(0)

      await panel.getByRole('button', { name: 'Foto 3 löschen' }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Foto löschen?')
      expect(state.deleted).toEqual([])
      await testInfo.attach(`vehicle-photos-delete-confirm-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Löschen' }).click()

      await expect.poll(() => state.deleted).toEqual(['ph-3'])
      await expect(panel.getByRole('img')).toHaveCount(2)
      for (const button of await panel.getByRole('button').all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`vehicle-photos-detail-sorted-de-${viewport.name}`, { body: await panel.screenshot(), contentType: 'image/png' })
    })

    test(`shows photos without any action to the read-only role (${viewport.name})`, async ({ page }, testInfo) => {
      await mockStock(page, [photo(1, true), photo(2)], 'DEMO')
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      const panel = page.getByTestId('vehicle-photo-panel')

      await expect(panel.getByRole('img')).toHaveCount(2)
      await expect(panel.getByRole('button')).toHaveCount(0)
      await expect(page.getByTestId('photo-drop-zone')).toHaveCount(0)
      await testInfo.attach(`vehicle-photos-read-only-de-${viewport.name}`, { body: await panel.screenshot(), contentType: 'image/png' })
    })

    test(`shows the cover small in the stock list (${viewport.name})`, async ({ page }, testInfo) => {
      await mockStock(page, [photo(1), photo(2, true)])
      await page.goto('/vehicle-stock')

      await expect(page.getByRole('img', { name: 'Titelbild' }).first()).toBeVisible()
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`vehicle-photos-stock-list-cover-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`shows the same photos in the vehicle file of a stock vehicle (${viewport.name})`, async ({ page }, testInfo) => {
      await mockStock(page, [photo(1, true), photo(2)])
      const customer = createMockCustomer({ id: 'cust-1' })
      const vehicle = {
        ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018 }),
        id: VEHICLE_ID,
        inventory_role: 'USED',
        open_due_dates: [],
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer,
      }
      const match = (path: string) => AutoCorePage.apiRouteMatcher(path)
      for (const [path, json] of [
        [`/api/vehicles/${VEHICLE_ID}`, vehicle],
        [`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null }],
        [`/api/vehicles/${VEHICLE_ID}/inspection-records`, []],
        [`/api/vehicles/${VEHICLE_ID}/notices`, { data: [] }],
        [`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null],
        [`/api/tyre-sets/by-vehicle/${VEHICLE_ID}`, []],
        [`/api/tyre-sets/by-customer/${customer.id}`, []],
        ['/api/inspection-source-connections', { data: [] }],
      ] as const) {
        await page.route(match(path), (route) => route.fulfill({ json }))
      }
      await page.goto(`/vehicles/${VEHICLE_ID}`)

      const panel = page.getByTestId('vehicle-photo-panel')
      await expect(panel.getByRole('img')).toHaveCount(2)
      await expect(panel).toContainText('Titelbild')
      await expectNoHorizontalScroll(page)
      await testInfo.attach(`vehicle-photos-vehicle-file-de-${viewport.name}`, { body: await panel.screenshot(), contentType: 'image/png' })
    })
  })
}
