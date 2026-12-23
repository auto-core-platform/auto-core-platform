import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, mockConsentPage } from './utils/consent-page-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }

/**
 * AUT-2832: several purposes and channels are granted in one dialog, with wording and version from the published
 * template. The API is mocked; the backend contract is covered in apps/core-api. Customer data is synthetic.
 */

const CUSTOMER_ID = 'cust-grant-001'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const VERSION_ID = '44444444-4444-4444-8444-444444444444'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const
const TEXTS = [
  { purpose: 'PICKERL_REMINDER', channel: 'EMAIL', text: 'Ich möchte per E-Mail an das Pickerl erinnert werden.' },
  { purpose: 'PICKERL_REMINDER', channel: 'SMS', text: 'Ich möchte per SMS an das Pickerl erinnert werden.' },
  { purpose: 'SERVICE_REMINDER', channel: 'EMAIL', text: 'Ich möchte per E-Mail an den Service erinnert werden.' },
  { purpose: 'SERVICE_REMINDER', channel: 'SMS', text: 'Ich möchte per SMS an den Service erinnert werden.' },
]
const PICKS = {
  de: ['Pickerl-Erinnerung · E-Mail', 'Pickerl-Erinnerung · SMS', 'Service-Erinnerung · E-Mail', 'Service-Erinnerung · SMS'],
}

type Options = {
  viewport: (typeof VIEWPORTS)[number]
  language?: 'de' | 'en'
  phone?: string | null
  published?: boolean
  failSave?: boolean
  /** The first save meets a newer revision: 409 once, then the reloaded preferences carry that revision. */
  conflictOnce?: boolean
}

async function openGrantDialog(page: Page, { viewport, language = 'de', phone = '+43 660 1234567', published = true, failSave = false, conflictOnce = false }: Options) {
  const state = { revision: 3, granted: new Set<string>(), requests: [] as Array<Record<string, unknown>> }
  await mockNoLegacyDocuments(page)
  await page.addInitScript((lng) => window.localStorage.setItem('acp:ui-language', lng), language)
  await page.setViewportSize(viewport)
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: { connection: 'NONE', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true },
    revision: () => state.revision,
    isGranted: (purpose, channel) => state.granted.has(`${purpose}|${channel}`),
    privacyControllers: () => [],
    history: () => [],
  })
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  // Registered after the shared mock, so this customer (with or without phone) wins.
  await route(`/api/customers/${CUSTOMER_ID}`, (r) =>
    r.fulfill(
      json({
        ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Maria', last_name: 'Huber', email: 'maria.huber@example.com' }),
        phone,
        communication_controller_legal_entity_ids: [LE_ID],
      }),
    ),
  )
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/consent-texts`), (r) =>
    r.fulfill(
      json(published ? { templateVersionId: VERSION_ID, textVersion: '2026-1', texts: TEXTS } : { templateVersionId: null, textVersion: null, texts: [] }),
    ),
  )
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/consent-grants`), (r) => {
    const body = r.request().postDataJSON() as { grants: Array<{ purpose: string; channel: string }> }
    state.requests.push(body)
    if (conflictOnce && state.requests.length === 1) {
      state.revision = 4
      return r.fulfill(json({ message: 'Stale communication state revision.' }, 409))
    }
    if (failSave) return r.fulfill(json({ message: 'Stale communication state revision.' }, 409))
    for (const grant of body.grants) state.granted.add(`${grant.purpose}|${grant.channel}`)
    return r.fulfill(json({ revision: 3 + body.grants.length, recorded: body.grants.length }, 201))
  })
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  const copy = language === 'de' ? deCustomers.consent : enCustomers.consent
  await page.getByRole('button', { name: copy.recordGrant }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return { state, dialog, copy }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Kunde → Einwilligungen: Marketing-Einwilligung erfassen (AUT-2832)', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('WHEN two purposes and two channels are ticked THEN one dialog records them with the template text and no typing', async ({ page }, testInfo) => {
        const { state, dialog, copy } = await openGrantDialog(page, { viewport })
        await expect(dialog.getByRole('textbox')).toHaveCount(0)
        for (const name of PICKS.de) await dialog.getByRole('checkbox', { name }).click()
        const texts = dialog.getByTestId('consent-grant-texts')
        await expect(texts).toContainText('2026-1')
        for (const { text } of TEXTS) await expect(texts).toContainText(text)
        await shot(page, testInfo, `consent-grant-selected-de-${viewport.width}`)

        await dialog.getByRole('button', { name: copy.confirmGrant }).click()
        await expect(page.locator('[data-sonner-toast]').filter({ hasText: copy.saved })).toBeVisible()
        await expect(page.getByRole('dialog')).toBeHidden()
        expect(state.requests).toHaveLength(1)
        expect(state.requests[0]).toMatchObject({
          template_version_id: VERSION_ID,
          expected_revision: 3,
          grants: TEXTS.map(({ purpose, channel }) => ({ purpose, channel })),
        })
        await expect(page.getByTestId('consent-preferences-matrix').getByRole('img', { name: copy.yes })).toHaveCount(4)
        await shot(page, testInfo, `consent-grant-saved-de-${viewport.width}`)
      })

      test('WHEN the customer has no phone number THEN SMS and Telefon are locked and say why', async ({ page }, testInfo) => {
        const { dialog } = await openGrantDialog(page, { viewport, phone: null })
        await expect(dialog.getByRole('checkbox', { name: 'Pickerl-Erinnerung · SMS' })).toBeDisabled()
        await expect(dialog.getByRole('checkbox', { name: 'Pickerl-Erinnerung · Telefon' })).toBeDisabled()
        await expect(dialog.getByRole('checkbox', { name: 'Pickerl-Erinnerung · E-Mail' })).toBeEnabled()
        await expect(dialog.getByTestId('consent-grant-locked')).toContainText('SMS, Telefon gesperrt: keine Telefonnummer')
        await shot(page, testInfo, `consent-grant-no-phone-de-${viewport.width}`)
      })

      test('WHEN no template is published THEN the dialog says so and links to the settings', async ({ page }, testInfo) => {
        const { dialog, copy } = await openGrantDialog(page, { viewport, published: false })
        await expect(dialog.getByTestId('consent-grant-no-template')).toContainText(copy.noTemplate)
        await expect(dialog.getByRole('link', { name: copy.openTemplateSettings })).toBeVisible()
        await expect(dialog.getByRole('button', { name: copy.confirmGrant })).toBeDisabled()
        await shot(page, testInfo, `consent-grant-no-template-de-${viewport.width}`)
      })

      test('WHEN the save meets a newer revision THEN the second save sends it and succeeds', async ({ page }, testInfo) => {
        const { state, dialog, copy } = await openGrantDialog(page, { viewport, conflictOnce: true })
        await dialog.getByRole('checkbox', { name: PICKS.de[0] }).click()
        const confirm = dialog.getByRole('button', { name: copy.confirmGrant })
        await confirm.click()
        await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
        await expect(confirm).toBeEnabled()
        await confirm.click()
        await expect(page.locator('[data-sonner-toast]').filter({ hasText: copy.saved })).toBeVisible()
        await expect(page.getByRole('dialog')).toBeHidden()
        expect(state.requests.map((request) => request.expected_revision)).toEqual([3, 4])
        expect(state.requests[1].idempotency_key).toBe(state.requests[0].idempotency_key)
        await shot(page, testInfo, `consent-grant-retry-saved-de-${viewport.width}`)
      })

      test('WHEN the save fails THEN an error is shown and the dialog stays open', async ({ page }, testInfo) => {
        const { dialog, copy } = await openGrantDialog(page, { viewport, failSave: true })
        await dialog.getByRole('checkbox', { name: PICKS.de[0] }).click()
        await dialog.getByRole('button', { name: copy.confirmGrant }).click()
        await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
        await expect(dialog).toBeVisible()
        await shot(page, testInfo, `consent-grant-error-de-${viewport.width}`)
      })
    })
  }

  test('WHEN the language is English THEN the dialog is in English', async ({ page }, testInfo) => {
    const { dialog, copy } = await openGrantDialog(page, { viewport: VIEWPORTS[0], language: 'en' })
    await expect(dialog.getByRole('heading', { name: copy.grantDialogTitle })).toBeVisible()
    await dialog.getByRole('checkbox').first().click()
    await expect(dialog.getByTestId('consent-grant-texts')).toContainText('Consent text · version 2026-1')
    await shot(page, testInfo, 'consent-grant-selected-en-375')
  })
})
