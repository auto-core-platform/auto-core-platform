import { expect, test, type Page } from '@playwright/test'
import { expectNoCriticalA11yViolations } from './utils/a11y'
import { heightOf } from './utils/height-of'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { DE_SHELL } from './helpers/de-shell'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackRequests } from './utils/settled-requests'
import { trackErrors } from './utils/track-errors'
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks'

const W = DE_WORKSHOP.warranty
const DOCS = deWorkshop.warranty.documents

const ORDER_ID = 'ws-warranty-claims-1'

type MockClaim = {
  id: string
  workshopOrderId: string
  type: 'GARANTIE' | 'KULANZ' | 'GEWAEHRLEISTUNG'
  status: 'DRAFT' | 'SUBMITTED_EXTERNALLY' | 'APPROVED' | 'REJECTED' | 'CLOSED'
  complaint: string | null
  causeCorrection: string | null
  claimedAmountNet: string | null
  linesNetAmount: string
  externalReference: string | null
  decisionDate: string | null
  decisionNote: string | null
  submittedAt: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  lines: []
}

function createMockClaim(overrides: Partial<MockClaim> = {}): MockClaim {
  const now = '2026-10-10T08:00:00.000Z'
  return {
    id: 'claim-kulanz-1',
    workshopOrderId: ORDER_ID,
    type: 'KULANZ',
    status: 'SUBMITTED_EXTERNALLY',
    complaint: 'Kupplung rutscht bei Kaltstart',
    causeCorrection: 'Geberzylinder getauscht',
    claimedAmountNet: '1250.00',
    linesNetAmount: '1250.00',
    externalReference: 'OEM-REF-0042',
    decisionDate: null,
    decisionNote: null,
    submittedAt: now,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
    lines: [],
    ...overrides,
  }
}

type WarrantyCopy = typeof W

async function expectClaimPdfPrintWithoutError(
  page: Page,
  copy: WarrantyCopy,
  options?: { switchToEnglish?: boolean },
) {
  const corePage = new AutoCorePage(page, 'Order')
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0410' })
  const claim = createMockClaim()
  const pdfRequests = { post: 0, get: 0 }

  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
  })
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [claim], meta: { total: 1 } }),
      })
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims/${claim.id}`),
    async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ...claim, pdfGenerationError: null }),
        })
        return
      }
      await route.continue()
    },
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(
      `/api/workshop/orders/${ORDER_ID}/warranty-claims/${claim.id}/pdf`,
    ),
    async (route) => {
      const method = route.request().method()
      if (method === 'POST') {
        pdfRequests.post += 1
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'PDF is ready', enqueued: false }),
        })
        return
      }
      if (method === 'GET') {
        pdfRequests.get += 1
        await route.fulfill({
          status: 200,
          contentType: 'application/pdf',
          body: Buffer.from('%PDF-1.4 warranty claim e2e'),
        })
        return
      }
      await route.abort()
    },
  )

  await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
  if (options?.switchToEnglish) {
    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click()
    await page.getByTestId('language-option-en').click()
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: copy.editor.print }).click()
  await expect(page.getByText(copy.editor.pdfDownloaded)).toBeVisible()
  await expect(page.getByText(copy.editor.pdfFailed)).not.toBeVisible()
  expect(pdfRequests.post).toBe(1)
  expect(pdfRequests.get).toBeGreaterThanOrEqual(1)
}

/** One order photo and the claim's file store: what is picked or uploaded is listed afterwards. */
async function mockClaimDocuments(page: Page, claimId: string) {
  const claimUrl = `/api/workshop/orders/${ORDER_ID}/warranty-claims/${claimId}`
  const documents: Array<Record<string, unknown>> = []
  const add = (fileName: string, mimeType: string, sourceMediaId: string | null) => {
    documents.push({
      id: `doc-${documents.length + 1}`,
      fileName,
      mimeType,
      sizeBytes: 12,
      sourceMediaId,
      uploadedAt: '2026-10-10T08:00:00.000Z',
      uploadedBy: 'Sabine Berater',
      removable: true,
    })
    return documents.at(-1)
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/documents`), (route) =>
    route.fulfill({
      json: {
        documents: [],
        photos: [{ id: 'photo-1', source: 'CHECK_IN', taskTitle: null, uploadedAt: '2026-10-10T07:00:00.000Z' }],
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/photos/photo-1/content`), (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${claimUrl}/documents`), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: documents } })
      : route.fulfill({ status: 201, json: add('protokoll.pdf', 'application/pdf', null) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`${claimUrl}/documents/photos`), (route) =>
    route.fulfill({ status: 201, json: add('schaden.jpg', 'image/jpeg', 'photo-1') }),
  )
}

test.describe('Garantie/Kulanz claims on a workshop order', () => {
  // No files and no approval requests; the test about the files registers its own store on top.
  test.beforeEach(async ({ page }) => {
    await page.route(/\/warranty-claims\/[^/?]+\/documents$/, (route) => route.fulfill({ json: { data: [] } }))
    await page.route(/\/api\/workshop\/orders\/[^/?]+\/documents$/, (route) =>
      route.fulfill({ json: { documents: [], photos: [] } }),
    )
    await page.route(/\/api\/workshop\/orders\/[^/?]+\/warranty-approvals$/, (route) =>
      route.fulfill({ json: { data: [] } }),
    )
  })

  test('opens the claims tab from the order and shows the claims with their status', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Order')
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0410' })
    const claim = createMockClaim()

    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [claim], meta: { total: 1 } }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims/${claim.id}`),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(claim) })
      },
    )

    await corePage.navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByRole('link', { name: deWorkshop.orderPage.warranty }).click()

    await page.waitForURL(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
    await expect(page.getByRole('heading', { name: W.claimsPage.title })).toBeVisible()
    await expect(page.getByRole('list', { name: W.list.aria })).toContainText(W.type.KULANZ)
    await expect(
      page.getByRole('heading', {
        name: W.editor.heading.replace('{{type}}', W.type.KULANZ),
      }),
    ).toBeVisible()
    await expect(page.getByLabel(W.editor.complaint)).toBeDisabled()
    await expect(page.getByLabel(W.editor.oemReference)).toHaveValue('OEM-REF-0042')
    await expectNoCriticalA11yViolations(page)
  })

  async function mockEmptyClaimsOrder(page: Page, created: MockClaim) {
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0410' })
    const posts: unknown[] = []
    const listed: MockClaim[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`),
      async (route) => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          posts.push(body)
          // The API stores what was sent: the returned and later listed claim carries the entered type and reason.
          Object.assign(created, body)
          listed.push(created)
          await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: listed, meta: { total: listed.length } }),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims/${created.id}`),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) })
      },
    )
    return posts
  }

  const draftClaim = () =>
    createMockClaim({
      id: 'claim-new-1',
      type: 'KULANZ',
      status: 'DRAFT',
      complaint: null,
      causeCorrection: null,
      claimedAmountNet: null,
      externalReference: null,
      submittedAt: null,
    })

  for (const width of [1280, 375]) {
    test(`shows one line with an action when no claim exists (DE ${width}px)`, async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, 'Order')
      await page.setViewportSize({ width, height: 812 })
      const posts = await mockEmptyClaimsOrder(page, draftClaim())

      await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      await expect(page.getByText(W.claimsPage.emptyText)).toBeVisible()
      await expect(page.getByRole('button', { name: W.claimsPage.emptyAction })).toBeVisible()
      expect(posts).toEqual([])
      await testInfo.attach(`aut-2501-warranty-empty-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`opens a dialog first and creates the draft only on save (DE ${width}px)`, async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, 'Order')
      await page.setViewportSize({ width, height: 812 })
      const claim = draftClaim()
      const posts = await mockEmptyClaimsOrder(page, claim)
      const D = W.claimsPage.dialog

      await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      await page.getByRole('button', { name: W.claimsPage.create, exact: true }).click()

      const dialog = page.getByRole('dialog', { name: D.title })
      await expect(dialog).toBeVisible()
      expect(posts).toEqual([])
      const save = dialog.getByRole('button', { name: D.save })
      await expect(save).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(D.missingComplaint)
      const saveBox = await save.boundingBox()
      const reasonBox = await dialog.getByTestId('disabled-reason').boundingBox()
      expect(reasonBox!.y).toBeGreaterThanOrEqual(saveBox!.y + saveBox!.height)
      await expectNoCriticalA11yViolations(page)
      await testInfo.attach(`aut-2501-warranty-dialog-disabled-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      // Anti-criterion: cancelling creates nothing.
      await dialog.getByRole('button', { name: D.cancel }).click()
      await expect(dialog).toBeHidden()
      expect(posts).toEqual([])

      await page.getByRole('button', { name: W.claimsPage.create, exact: true }).click()
      await dialog.getByLabel(D.complaint).fill('Kupplung rutscht')
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await save.click()

      await expect(
        page.getByRole('heading', { name: W.editor.heading.replace('{{type}}', W.type.GARANTIE) }),
      ).toBeVisible()
      await expect(page.getByLabel(W.editor.complaint)).toHaveValue('Kupplung rutscht')
      expect(posts).toEqual([{ type: 'GARANTIE', complaint: 'Kupplung rutscht' }])
      await expectNoCriticalA11yViolations(page)
      await testInfo.attach(`aut-2501-warranty-created-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`names what is missing under "mark as submitted" (DE ${width}px)`, async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, 'Order')
      await page.setViewportSize({ width, height: 812 })
      const claim = draftClaim()
      await mockEmptyClaimsOrder(page, claim)
      await page.route(
        AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`),
        async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [claim], meta: { total: 1 } }),
          })
        },
      )

      await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      const submit = page.getByRole('button', { name: W.editor.markSubmitted })
      await expect(submit).toBeDisabled()
      const reason = page.getByTestId('disabled-reason')
      await expect(reason).toContainText(
        W.editor.submitMissing.replace(
          '{{items}}',
          [
            W.editor.missingComplaint,
            W.editor.missingAmount,
            W.editor.missingLine,
          ].join(', '),
        ),
      )
      await expect(submit).toHaveAttribute('aria-describedby', await reason.getAttribute('id') ?? '')
      await testInfo.attach(`aut-2501-warranty-submit-reason-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  /** A stateful mock of the claims API: it creates one claim per key, like the real one. */
  async function mockClaimStore(page: Page, initial: MockClaim[] = []) {
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0410' })
    const claims = [...initial]
    const keys: (string | undefined)[] = []
    const byKey = new Map<string, MockClaim>()
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) })
    })
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`),
      async (route) => {
        const request = route.request()
        if (request.method() !== 'POST') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: claims, meta: { total: claims.length } }),
          })
          return
        }
        const key = request.headers()['idempotency-key']
        keys.push(key)
        let claim = byKey.get(key)
        if (!claim) {
          claim = { ...draftClaim(), id: `claim-new-${claims.length + 1}`, ...request.postDataJSON() } as MockClaim
          claims.push(claim)
          byKey.set(key, claim)
        }
        // Slow network: both clicks of the double click happen while the first request is open.
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(claim) })
      },
    )
    await page.route(
      (url) => url.pathname.includes(`/api/workshop/orders/${ORDER_ID}/warranty-claims/`),
      async (route) => {
        const id = new URL(route.request().url()).pathname.split('/').pop()
        const index = claims.findIndex((claim) => claim.id === id)
        if (route.request().method() === 'DELETE') {
          claims.splice(index, 1)
          await route.fulfill({ status: 204 })
          return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(claims[index]) })
      },
    )
    return { claims, keys }
  }

  /** Errors of the tested flow. Failed loads of app shell requests without a backend are not part of it. */
  function collectErrors(page: Page) {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const isLoadFailure = message.text().startsWith('Failed to load resource')
      if (!isLoadFailure || message.location().url.includes('/warranty-claims')) errors.push(message.text())
    })
    page.on('response', (response) => {
      if (response.url().includes('/warranty-claims') && response.status() >= 400) errors.push(response.url())
    })
    return errors
  }

  for (const width of [1280, 375]) {
    test(`creates one claim for a double click on a slow network (DE ${width}px)`, async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, 'Order')
      await page.setViewportSize({ width, height: 812 })
      const store = await mockClaimStore(page)
      const errors = collectErrors(page)
      const D = W.claimsPage.dialog

      await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      await page.getByRole('button', { name: W.claimsPage.create, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: D.title })
      await dialog.getByLabel(D.complaint).fill('Kupplung rutscht')
      await dialog.getByRole('button', { name: D.save }).dblclick()

      await expect(dialog).toBeHidden()
      await expect(page.getByRole('list', { name: W.list.aria }).getByRole('listitem')).toHaveCount(1)
      await expect(page.getByText(W.claimsPage.created)).toHaveCount(1)
      expect(store.keys).toHaveLength(1)
      expect(store.keys[0]).toBeTruthy()
      expect(errors).toEqual([])
      await testInfo.attach(`aut-4227-double-click-one-claim-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`deletes a draft after a confirmation (DE ${width}px)`, async ({ page }, testInfo) => {
      const corePage = new AutoCorePage(page, 'Order')
      await page.setViewportSize({ width, height: 812 })
      const store = await mockClaimStore(page, [draftClaim()])
      const errors = collectErrors(page)

      await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      await page.getByRole('button', { name: W.editor.deleteDraft }).click()
      const confirmation = page.getByRole('alertdialog', { name: W.editor.deleteTitle })
      await expect(confirmation).toBeVisible()
      expect(store.claims).toHaveLength(1)
      await expectNoCriticalA11yViolations(page)
      await testInfo.attach(`aut-4227-delete-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await confirmation.getByRole('button', { name: W.editor.deleteDraft }).click()
      await expect(confirmation).toBeHidden()
      await expect(page.getByText(W.editor.draftDeleted)).toBeVisible()
      await expect(page.getByText(W.claimsPage.emptyText)).toBeVisible()
      expect(store.claims).toHaveLength(0)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-4227-draft-deleted-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  test('records a rejection and files the claim again as goodwill (DE 375px)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    await page.setViewportSize({ width: 375, height: 812 })
    const claim = createMockClaim({ id: 'claim-garantie-1', type: 'GARANTIE', lines: [] })
    const store = await mockClaimStore(page, [claim])
    await page.route(
      (url) => url.pathname.endsWith(`/warranty-claims/${claim.id}`),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          Object.assign(store.claims[0], route.request().postDataJSON())
        }
        await route.fulfill({ json: store.claims[0] })
      },
    )
    const refiles: unknown[] = []
    await page.route(
      (url) => url.pathname.endsWith(`/warranty-claims/${claim.id}/refile`),
      async (route) => {
        const body = route.request().postDataJSON()
        refiles.push(body)
        store.claims[0].status = 'CLOSED'
        const copy = {
          ...claim,
          ...body,
          id: 'claim-new-1',
          status: 'DRAFT' as const,
          externalReference: null,
          submittedAt: null,
          decisionDate: null,
          decisionNote: null,
          decisionOutcome: null,
          lines: [labourLine],
          refiledFromClaimId: claim.id,
        }
        store.claims.push(copy)
        await route.fulfill({ status: 201, json: copy })
      },
    )
    await page.route(
      (url) => url.pathname.endsWith('/warranty-claims/claim-new-1/documents'),
      (route) => route.fulfill({ json: { data: [] } }),
    )
    const errors = collectErrors(page)
    const D = deWorkshop.warranty.decisionDialog

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
    await page.getByRole('button', { name: W.editor.recordRejection }).click()
    const rejection = page.getByRole('dialog')
    await rejection.getByLabel(D.date).fill('10.10.2026')
    await rejection.getByRole('button', { name: D.reject }).click()
    await expect(rejection).toBeHidden()

    // The way back for a wrong entry: look at its confirmation, then keep the rejection.
    await page.getByRole('button', { name: W.editor.revertDecision }).click()
    const takeBack = page.getByRole('alertdialog', { name: W.editor.revertTitle })
    await expect(takeBack).toBeVisible()
    await expectNoCriticalA11yViolations(page)
    await testInfo.attach('aut-4234-revert-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await takeBack.getByRole('button', { name: W.editor.cancel }).click()
    await expect(takeBack).toBeHidden()

    // Two clicks to the new draft: "file again", then "create draft".
    await page.getByRole('button', { name: W.editor.refile }).click()
    const confirmation = page.getByRole('alertdialog', { name: W.editor.refileTitle })
    await expect(confirmation.getByRole('combobox')).toHaveText(W.type.KULANZ)
    await expectNoCriticalA11yViolations(page)
    await testInfo.attach('aut-4234-refile-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await confirmation.getByRole('button', { name: W.editor.refileConfirm }).click()

    await expect(
      page.getByRole('heading', { name: W.editor.heading.replace('{{type}}', W.type.KULANZ) }),
    ).toBeVisible()
    await expect(page.getByLabel(W.editor.complaint)).toBeEnabled()
    await expect(page.getByRole('link', { name: new RegExp(W.editor.refiledFrom.split(':')[0]) })).toBeVisible()
    expect(refiles).toEqual([{ type: 'KULANZ' }])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    expect(errors).toEqual([])
    await testInfo.attach('aut-4234-refiled-draft-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  const brandFields = {
    fields: [
      { key: 'vin', required: true },
      { key: 'faultCode', required: true, codes: ['F100', 'F200'] },
      { key: 'photo', required: true },
      { key: 'originalInvoiceNumber', required: false },
    ],
    values: [
      { key: 'vin', value: 'WVWZZZ1JZXW000001' },
      { key: 'faultCode', value: '' },
      { key: 'photo', value: '' },
      { key: 'originalInvoiceNumber', value: '' },
    ],
    missing: ['faultCode', 'photo'],
    warnings: [],
    brandId: 7,
    answerFile: true,
  }

  const labourLine = {
    id: 'wcl-1',
    workshopTaskLineItemId: 'item-labor',
    lineType: 'LABOR',
    itemNo: 'LAB-1',
    description: 'Kupplung entlüften',
    quantity: '2.500',
    unitPrice: '100.00',
    netAmount: '250.00',
  }

  test('shows the brand fields, the portal question and the answer import on a phone (DE 375px)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    await page.setViewportSize({ width: 375, height: 812 })
    await mockClaimStore(page, [
      { ...draftClaim(), lines: [labourLine], complaint: 'Kupplung rutscht', claimedAmountNet: '300.00' },
    ])
    await page.route(
      (url) => url.pathname.endsWith('/warranty-claims/claim-new-1/fields'),
      async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(brandFields) })
      },
    )

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
    const missing = `${W.field.faultCode}, ${W.field.photo}`
    await expect(page.getByText(W.brand.missing.replace('{{fields}}', missing))).toBeVisible()
    await page.getByRole('heading', { name: W.brand.heading }).scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await testInfo.attach('aut-4583-brand-fields-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: W.editor.markSubmitted }).click()
    const submitDialog = page.getByRole('dialog', { name: W.brand.submitTitle })
    await expect(submitDialog.getByRole('button', { name: W.brand.confirmSubmitted })).toBeDisabled()
    await testInfo.attach('aut-4583-portal-submitted-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(submitDialog).toBeHidden()

    await page.getByRole('button', { name: W.brand.importAnswer }).click()
    const importDialog = page.getByRole('dialog', { name: W.brand.importTitle })
    await expect(importDialog).toBeVisible()
    await testInfo.attach('aut-4583-answer-import-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  /** One stored draft for all windows. Like the API, it refuses a complaint written over an unseen one (AUT-4236). */
  async function mockSharedDraft(page: Page, claim: MockClaim) {
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0410' })
    const claimUrl = `/api/workshop/orders/${ORDER_ID}/warranty-claims/${claim.id}`
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ json: order }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (route) =>
      route.fulfill({ json: { data: [claim], meta: { total: 1 } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(claimUrl), async (route) => {
      if (route.request().method() === 'PATCH') {
        const { base, ...changes } = route.request().postDataJSON() as Partial<MockClaim> & { base: Partial<MockClaim> }
        if (base.complaint !== claim.complaint && changes.complaint !== claim.complaint) {
          await route.fulfill({ status: 409, json: { code: 'WARRANTY_CLAIM_STALE', message: 'stale' } })
          return
        }
        Object.assign(claim, changes)
      }
      await route.fulfill({ json: claim })
    })
  }

  test('WHEN a second window saves the same draft text at 375px THEN it is told and keeps its own text', async ({
    page,
    context,
  }, testInfo) => {
    const claim = { ...draftClaim(), complaint: 'Kupplung rutscht' }
    const second = await context.newPage()
    const refused = { status: 409, urlSuffix: `/warranty-claims/${claim.id}` }
    const errors = [trackErrors(page), trackErrors(second, refused)]
    // The beforeEach mocks belong to the first window only.
    await second.route(/\/warranty-claims\/[^/?]+\/documents$/, (route) => route.fulfill({ json: { data: [] } }))
    await second.route(/\/api\/workshop\/orders\/[^/?]+\/documents$/, (route) =>
      route.fulfill({ json: { documents: [], photos: [] } }),
    )
    await second.route(/\/api\/workshop\/orders\/[^/?]+\/warranty-approvals$/, (route) =>
      route.fulfill({ json: { data: [] } }),
    )
    for (const window of [page, second]) {
      await window.setViewportSize({ width: 375, height: 812 })
      await mockSharedDraft(window, claim)
      await new AutoCorePage(window, 'Order').navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
      await expect(window.getByLabel(W.editor.complaint)).toHaveValue('Kupplung rutscht')
    }

    await page.getByLabel(W.editor.complaint).fill('Text aus Fenster eins')
    await expect.poll(() => claim.complaint).toBe('Text aus Fenster eins')
    await second.getByLabel(W.editor.complaint).fill('Text aus Fenster zwei')

    const notice = second.getByRole('alert').filter({ hasText: deWorkshop.warranty.stale.title })
    await expect(notice).toBeVisible()
    await expect(second.getByLabel(W.editor.complaint)).toHaveValue('Text aus Fenster zwei')
    expect(claim.complaint).toBe('Text aus Fenster eins')
    const reload = notice.getByRole('button', { name: deWorkshop.warranty.stale.reload })
    await expect.poll(heightOf(reload)).toBeGreaterThanOrEqual(44)
    await reload.click()

    const choice = second.getByRole('alertdialog', { name: deWorkshop.warranty.stale.title })
    await expect(choice.getByTestId('claim-conflict-complaint-theirs')).toContainText('Text aus Fenster eins')
    await expect(choice.getByTestId('claim-conflict-complaint-mine')).toContainText('Text aus Fenster zwei')
    await expectNoPageScroll(second)
    await testInfo.attach('aut-4236-claim-changed-choice-de-375', {
      body: await second.screenshot(),
      contentType: 'image/png',
    })

    await choice.getByRole('button', { name: deWorkshop.orderDetail.conflict.saveMine }).click()
    await expect.poll(() => claim.complaint).toBe('Text aus Fenster zwei')
    await expect(notice).toBeHidden()
    expect(errors).toEqual([[], []])
  })

  test('offers no delete for a submitted claim (DE)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    await mockClaimStore(page, [createMockClaim()])

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
    await expect(page.getByRole('button', { name: W.editor.print })).toBeVisible()
    await expect(page.getByRole('button', { name: W.editor.deleteDraft })).toHaveCount(0)
    await testInfo.attach('aut-4227-submitted-no-delete-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('starts the claim PDF download without an error toast (DE)', async ({ page }) => {
    await expectClaimPdfPrintWithoutError(page, W)
  })

  test('starts the claim PDF download without an error toast (EN)', async ({ page }) => {
    await expectClaimPdfPrintWithoutError(page, enWorkshop.warranty, {
      switchToEnglish: true,
    })
  })

  test('starts the claim PDF download without an error toast at 375px (DE)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await expectClaimPdfPrintWithoutError(page, W)
  })

  /** AUT-4582: an order with one labor line and a stateful mock of its approval requests. */
  async function mockApprovalOrder(page: Page) {
    const order = createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0410',
    })
    // As the order detail API sends it: `line_items` holds the database rows, `lineItems` what the web reads.
    const row = { id: 'line-1', type: 'LABOR', item_no: 'LAB-1', description: 'Getriebe ersetzen', quantity: '1', unit_price: '3000' }
    const line = { id: 'line-1', type: 'LABOR', itemNo: 'LAB-1', description: 'Getriebe ersetzen', qty: 1, unitPrice: 3000 }
    const task = { id: 'task-1', title: 'Getriebe', status: 'NOT_STARTED', line_items: [row], lineItems: [line] }
    const withWork = { ...order, tasks: [task] }
    const requests: Record<string, unknown>[] = []
    const posts: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill({ json: withWork }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0 } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-approvals`), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { data: requests } })
      const body = route.request().postDataJSON()
      posts.push(body)
      requests.push({
        id: 'request-1',
        workshopOrderId: ORDER_ID,
        type: body.type,
        status: 'ASKED',
        reason: body.reason,
        plannedLines: [],
        plannedAmountNet: '3000.00',
        askedOn: new Date().toISOString().slice(0, 10),
        approvalNumber: null,
        validUntil: null,
        partsSharePct: null,
        laborSharePct: null,
        maxAmountNet: null,
        previousRequestId: null,
        claimId: null,
        superseded: false,
        coveredLineIds: ['line-1'],
        hints: ['AWAITING_ANSWER'],
        proposal: null,
      })
      return route.fulfill({ status: 201, json: requests[0] })
    })
    return posts
  }

  test('asks the manufacturer for approval and opens the answer (DE 375px)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    await page.setViewportSize({ width: 375, height: 812 })
    const posts = await mockApprovalOrder(page)
    const A = W.approval

    await corePage.navigate(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)
    await page.getByRole('button', { name: W.askApproval }).click()
    const ask = page.getByRole('dialog', { name: A.ask.title })
    await ask.getByLabel(A.ask.reason).fill('Getriebe schaltet nicht')
    await ask.getByRole('checkbox').check()
    await expect(ask.getByTestId('disabled-reason')).toHaveCount(0)
    await expectNoCriticalA11yViolations(page)
    await testInfo.attach('aut-4582-approval-ask-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await ask.getByRole('button', { name: A.ask.save }).click()
    await expect(ask).toBeHidden()
    await expect.poll(() => posts).toHaveLength(1)
    const card = page.getByTestId('approval-card')
    await expect(card).toContainText(A.status.ASKED)
    await testInfo.attach('aut-4582-approval-section-de-375', {
      body: await card.screenshot(),
      contentType: 'image/png',
    })
    await card.getByRole('button', { name: A.action.answer }).click()

    const answer = page.getByRole('dialog', { name: A.answer.title })
    await answer.getByLabel(A.answer.number).fill('4711')
    await answer.getByLabel(A.answer.partsShare).fill('70')
    await answer.getByLabel(A.answer.laborShare).fill('50')
    await expect(answer.getByTestId('disabled-reason')).toHaveText(A.answer.needValidUntil)
    await expectNoCriticalA11yViolations(page)
    await testInfo.attach('aut-4582-approval-answer-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN an order photo is ticked and a PDF uploaded at 375px THEN both stay on the claim after a reload', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page)
    const requestsSettled = trackRequests(page)
    const claim = draftClaim()
    await mockWorkshopOrderPage(page, ORDER_ID, 'WO-2026-0410')
    await mockEmptyClaimsOrder(page, claim)
    await mockClaimDocuments(page, claim.id)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/warranty-claims`), (route) =>
      route.fulfill({ json: { data: [claim], meta: { total: 1 } } }),
    )
    await mockScopeContextHandshake(page)
    await page.goto(`/workshop/orders/${ORDER_ID}/garantie-kulanz`)

    const section = page.getByRole('region', { name: DOCS.title })
    await expect(section.getByText(DOCS.empty)).toBeVisible()
    const photo = section.getByRole('checkbox', { name: new RegExp(DOCS.photoCheckIn) })
    // The tick appears once the server has stored the copy.
    await photo.click()
    const rows = section.getByTestId('claim-document')
    await expect(rows).toHaveCount(1)
    await section.getByTestId('claim-document-file-input').setInputFiles({
      name: 'protokoll.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    })
    await expect(rows).toHaveCount(2)

    await requestsSettled()
    await page.reload()
    await expect(rows).toHaveCount(2)
    await expect(photo).toBeChecked()
    await expect(section.locator('img')).toBeVisible()
    await expectNoPageScroll(page)
    for (const control of [
      section.getByRole('button', { name: DOCS.add }),
      section.getByRole('button', { name: DOCS.downloadAll }),
      rows.first().getByRole('button', { name: DOCS.download, exact: true }),
      rows.first().getByRole('button', { name: DOCS.delete, exact: true }),
    ]) {
      await expect.poll(async () => (await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
    }
    await expectNoCriticalA11yViolations(page)
    expect(errors).toEqual([])
    await testInfo.attach('warranty-claim-documents-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Warranty claim overview (AUT-4231)', () => {
  const overviewRow = (
    number: number,
    patch: Partial<{
      status: MockClaim['status']
      submitByDate: string | null
      followUpDate: string | null
      siteId: string
      siteName: string
      isActiveSite: boolean
    }>,
  ) => ({
    id: `claim-overview-${number}`,
    workshopOrderId: `order-overview-${number}`,
    orderNumber: `WO-2026-050${number}`,
    siteId: 'site-1',
    siteName: 'Wien',
    isActiveSite: true,
    vehicleName: 'VW Golf',
    vehiclePlate: `W-DEMO${number}`,
    type: 'GARANTIE' as const,
    status: 'DRAFT' as MockClaim['status'],
    claimedAmountNet: `${number * 120}.00`,
    submitByDate: null as string | null,
    followUpDate: null as string | null,
    createdAt: '2026-10-10T08:00:00.000Z',
    ...patch,
  })

  test('lists claims of three orders by deadline, filters them and asks before a site switch on a phone (DE 375px)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Order')
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    // The API sorts; far past and far future days keep the overdue marks stable on every run date.
    const rows = [
      overviewRow(1, { submitByDate: '2000-01-01' }),
      overviewRow(2, { status: 'SUBMITTED_EXTERNALLY', followUpDate: '2999-01-01' }),
      overviewRow(3, { status: 'CLOSED' }),
      overviewRow(4, { siteId: 'site-2', siteName: 'Graz', isActiveSite: false }),
    ]
    await page.route(
      (url) => url.pathname === '/api/workshop/warranty-claims',
      async (route) => {
        const statuses = new URL(route.request().url()).searchParams.get('status')?.split(',')
        const data = rows.filter((row) => !statuses || statuses.includes(row.status))
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data, meta: { total: data.length, page: 1, pageSize: 50 } }),
        })
      },
    )
    const copy = deWorkshop.warrantyOverview

    await corePage.navigate('/workshop/warranty-claims')
    await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
    await expect(page.getByText('WO-2026-0501')).toBeVisible()
    await expect(page.getByText('WO-2026-0502')).toBeVisible()
    await expect(page.getByText('WO-2026-0503')).toBeHidden()
    await expect(page.getByText(/^WO-2026-050\d$/)).toHaveText(['WO-2026-0501', 'WO-2026-0502', 'WO-2026-0504'])
    await expect(page.getByText(copy.overdue)).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await testInfo.attach('aut-4231-warranty-overview-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await expectNoCriticalA11yViolations(page)

    // A claim of another site: the dialog asks before the active site changes.
    await page.getByText('WO-2026-0504').click()
    const dialog = page.getByRole('alertdialog', { name: copy.switchSite.title })
    await expect(dialog).toContainText(
      copy.switchSite.message.replace('{{orderNumber}}', 'WO-2026-0504').replace('{{site}}', 'Graz'),
    )
    await testInfo.attach('aut-4231-warranty-switch-site-dialog-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: copy.switchSite.cancel }).click()
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: deWorkshop.warranty.statusFilter.CLOSED }).click()
    await expect(page.getByText('WO-2026-0503')).toBeVisible()
    await expect(page.getByText('WO-2026-0501')).toBeHidden()
    await testInfo.attach('aut-4231-warranty-overview-closed-de-375', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
