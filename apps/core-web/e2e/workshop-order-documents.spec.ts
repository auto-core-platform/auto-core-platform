import { expect, test, type Page } from './fixtures/test'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackRequests } from './utils/settled-requests'
import { trackErrors } from './utils/track-errors'
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'

const ORDER_ID = 'wo-4038'
const DOCUMENTS = `/api/workshop/orders/${ORDER_ID}/documents`
const text = deWorkshop.orderDocuments

type Document = Record<string, unknown> & { id: string }

/** The store of the order's files: uploads are listed afterwards, a deleted one stays listed as deleted. */
async function mockDocumentStore(page: Page) {
  const documents: Document[] = []
  const uploadedNames = ['gutachten.pdf', 'front.jpg', 'heck.jpg']
  await page.route(AutoCorePage.apiRouteMatcher(DOCUMENTS), (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { documents, photos: [] } })
    const fileName = uploadedNames[documents.length]
    documents.push({
      id: `doc-${documents.length + 1}`,
      category: fileName.endsWith('.pdf') ? 'OTHER' : 'PHOTO',
      fileName,
      mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
      sizeBytes: 12,
      uploadedAt: '2026-01-05T09:30:00.000Z',
      uploadedBy: 'Sabine Berater',
      deletedAt: null,
      deletedBy: null,
    })
    return route.fulfill({ status: 201, json: documents.at(-1) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${DOCUMENTS}/doc-1`), (route) => {
    Object.assign(documents[0], { deletedAt: '2026-01-05T09:40:00.000Z', deletedBy: 'Sabine Berater' })
    return route.fulfill({ status: 204 })
  })
}

test.describe('Workshop order documents (AUT-4038)', () => {
  test('WHEN a PDF and two pictures are added at 375px THEN they stay after a reload and one can be deleted with undo', { tag: '@mobile' }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requestsSettled = trackRequests(page)
    await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-0051')
    await mockDocumentStore(page)
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), (route) => route.fulfill({ json: { data: [] } }))
    await page.goto(`/workshop/orders/${ORDER_ID}`)

    const card = page.getByTestId('order-documents-card')
    await expect(card.getByText(text.empty)).toBeVisible()
    await expect(card.getByRole('button', { name: text.camera })).toBeVisible()
    await card.getByTestId('order-document-file-input').setInputFiles([
      { name: 'gutachten.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') },
      { name: 'front.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a') },
      { name: 'heck.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('b') },
    ])
    const rows = card.getByTestId('order-document')
    await expect(rows).toHaveCount(3)

    await requestsSettled()
    await page.reload()
    await expect(rows).toHaveCount(3)
    await rows.filter({ hasText: 'gutachten.pdf' }).getByRole('button', { name: text.delete }).tap()

    const deleted = card.getByTestId('order-document-deleted')
    await expect(deleted).toContainText('Sabine Berater')
    await expect(deleted.getByRole('button', { name: text.undo })).toBeVisible()
    await expect(rows).toHaveCount(2)
    await expectNoPageScroll(page)
    for (const control of [card.getByRole('button', { name: text.add }), rows.first().getByRole('button', { name: text.delete }), rows.first().getByRole('combobox')]) {
      await expect.poll(async () => (await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    }
    expect(errors).toEqual([])
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('workshop-order-documents-de-375', {
      body: await card.screenshot(),
      contentType: 'image/png',
    })
  })
})
