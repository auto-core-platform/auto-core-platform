import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackFlowErrors } from './helpers/flow-errors'
import { createMockLegalEntity } from './utils/mock-factories'

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

type MockSite = Record<string, unknown> & { id: string; code: string; name: string }

function siteRow(overrides: Partial<MockSite> = {}): MockSite {
  return {
    id: 'site-1',
    tenant_id: 'tenant-1',
    legal_entity_id: 'legal-entity-1',
    code: 'WIE',
    name: 'Wien',
    address_street: null,
    address_city: null,
    address_zip: null,
    timezone: 'Europe/Vienna',
    holiday_country_iso: 'AT',
    holiday_subdivision_code: null,
    is_active: true,
    legal_entity: { id: 'legal-entity-1', name: 'Example GmbH', country_iso: 'AT' },
    _count: { memberships: 1, bays: 0, storageLocations: 0 },
    ...overrides,
  }
}

type Requests = { posts: Record<string, unknown>[]; patches: Record<string, unknown>[]; mySitesFetches: number; flow: ReturnType<typeof trackFlowErrors> }

async function openSites(
  page: Page,
  options: {
    sites?: MockSite[]
    role?: string
    postResponse?: { status: number; body: unknown }
  } = {},
): Promise<Requests> {
  const { sites = [siteRow()], role = 'ADMIN', postResponse } = options
  const rows = [...sites]
  const requests: Requests = { posts: [], patches: [], mySitesFetches: 0, flow: { consoleErrors: [], failedResponses: [] } }
  const entities = [
    createMockLegalEntity(),
    createMockLegalEntity({ id: 'legal-entity-2', name: 'Autohaus Zweig Graz GmbH' }),
  ]

  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
  await new AutoCorePage(page, '').navigate('/settings/sites')
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json(entities)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/]+\/memberships/), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/?]+$/), async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const body = route.request().postDataJSON() as Record<string, unknown>
    requests.patches.push(body)
    const id = route.request().url().split('/').pop() ?? ''
    const row = rows.find((site) => site.id === id)
    if (row && typeof body.isActive === 'boolean') row.is_active = body.isActive
    if (row && typeof body.name === 'string') row.name = body.name
    return route.fulfill(json(row ?? {}))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      requests.posts.push(body)
      if (postResponse) return route.fulfill(json(postResponse.body, postResponse.status))
      const created = siteRow({
        id: 'site-new',
        code: String(body.code),
        name: String(body.name),
        legal_entity_id: String(body.legalEntityId),
        legal_entity: { id: String(body.legalEntityId), name: 'Autohaus Zweig Graz GmbH', country_iso: 'AT' },
        _count: { memberships: 0, bays: 0, storageLocations: 0 },
      })
      rows.push(created)
      return route.fulfill(json(created, 201))
    }
    return route.fulfill(json(rows))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => {
    requests.mySitesFetches += 1
    return route.fulfill(json([]))
  })
  await page.reload()
  await page.waitForLoadState('networkidle')
  // Tracked from here on: the first load happens before the mocks exist.
  requests.flow = trackSiteFlowErrors(page)
  return requests
}

/** Console errors and failing /api/sites calls of the flow (the generic helper only watches invoices and inventory). */
function trackSiteFlowErrors(page: Page) {
  const tracker = trackFlowErrors(page)
  page.on('response', (res) => {
    if (res.url().includes('/api/sites') && res.status() >= 400) {
      tracker.failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
    }
  })
  return tracker
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Sites settings (AUT-1641)', () => {
  test('WHEN an admin creates a site for the new legal entity THEN it is listed and members can be assigned', async (
    { page },
    testInfo,
  ) => {
    const requests = await openSites(page)
    await page.getByRole('button', { name: deSettings.sites.createButton }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: deSettings.sites.dialog.createTitle })).toBeVisible()
    // The most recently added legal entity is preselected.
    await expect(dialog.getByLabel(deSettings.sites.dialog.legalEntity)).toContainText('Autohaus Zweig Graz GmbH')
    const switcherFetchesBefore = requests.mySitesFetches
    await dialog.getByLabel(deSettings.sites.dialog.code, { exact: true }).fill('GRZ-S')
    await dialog.getByLabel(deSettings.sites.dialog.name, { exact: true }).fill('Graz-Süd')
    await dialog.getByLabel(deSettings.sites.dialog.region).click()
    await page.getByRole('option', { name: 'Steiermark' }).click()
    await shot(page, testInfo, 'site-create-dialog-de-1280')
    await dialog.getByRole('button', { name: deSettings.sites.dialog.create }).click()

    await expect(page.getByRole('cell', { name: 'Graz-Süd' })).toBeVisible()
    // The site switcher list (/api/me/sites) is refetched so assigned members see the new site.
    await expect.poll(() => requests.mySitesFetches).toBeGreaterThan(switcherFetchesBefore)
    expect(requests.posts[0]).toMatchObject({
      legalEntityId: 'legal-entity-2',
      code: 'GRZ-S',
      name: 'Graz-Süd',
      holidaySubdivisionCode: 'AT-6',
    })
    await expect(
      page.getByRole('heading', { name: deSettings.sites.memberships.title.replace('{{name}}', 'Graz-Süd') }),
    ).toBeVisible()
    await shot(page, testInfo, 'site-created-members-next-de-1280')
    expect(requests.flow.consoleErrors).toEqual([])
    expect(requests.flow.failedResponses).toEqual([])
  })

  test('AUT-2617 WHEN the site dialog opens THEN no hint about assigning members follows the title', async ({ page }, testInfo) => {
    await openSites(page)
    await page.getByRole('button', { name: deSettings.sites.createButton }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: deSettings.sites.dialog.createTitle })).toBeVisible()
    await expect(dialog.getByText('Danach Mitglieder zuordnen.')).toHaveCount(0)
    await expect(dialog).not.toHaveAttribute('aria-describedby', /.+/)
    await shot(page, testInfo, 'site-dialog-no-hint-de-1280')
  })

  test('WHEN the site code already exists THEN the code field shows the DE message', async ({ page }, testInfo) => {
    await openSites(page, {
      postResponse: {
        status: 409,
        body: { statusCode: 409, code: 'SITE_CODE_TAKEN', message: 'A site with that code already exists in this tenant.' },
      },
    })
    await page.getByRole('button', { name: deSettings.sites.createButton }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(deSettings.sites.dialog.code, { exact: true }).fill('WIE')
    await dialog.getByLabel(deSettings.sites.dialog.name, { exact: true }).fill('Wien 2')
    await dialog.getByRole('button', { name: deSettings.sites.dialog.create }).click()

    await expect(dialog.getByRole('alert')).toHaveText(deErrors.codes.SITE_CODE_TAKEN)
    await shot(page, testInfo, 'site-code-taken-de-1280')
  })

  for (const { width, height } of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`AUT-2602 WHEN the API refuses the site code format THEN the code field shows the DE message and the entries stay (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const requests = await openSites(page, {
        postResponse: {
          status: 400,
          body: { statusCode: 400, code: 'MASTER_DATA_VALIDATION_FAILED', message: 'Validation failed', field_issues: [{ field: 'code', code: 'invalid_format' }] },
        },
      })
      await page.getByRole('button', { name: deSettings.sites.createButton }).click()
      const dialog = page.getByRole('dialog')
      const code = dialog.getByLabel(deSettings.sites.dialog.code, { exact: true })
      await expect(code).toHaveAttribute('maxlength', '32')
      await expect(dialog.getByLabel(deSettings.sites.dialog.street, { exact: true })).toHaveAttribute('maxlength', '200')
      await code.fill('qa24 r12!')
      await dialog.getByLabel(deSettings.sites.dialog.name, { exact: true }).fill('Graz')
      await dialog.getByRole('button', { name: deSettings.sites.dialog.create }).click()

      await expect(dialog.getByRole('alert')).toHaveText(deErrors.issues.invalid_format)
      await expect(code).toHaveValue('qa24 r12!')
      expect(requests.posts).toHaveLength(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await shot(page, testInfo, `site-code-invalid-format-de-${width}`)
    })
  }

  test('WHEN the creation fails on the server THEN an error toast shows and the dialog stays open', async (
    { page },
    testInfo,
  ) => {
    await openSites(page, { postResponse: { status: 500, body: { statusCode: 500, message: 'boom' } } })
    await page.getByRole('button', { name: deSettings.sites.createButton }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(deSettings.sites.dialog.code, { exact: true }).fill('X1')
    await dialog.getByLabel(deSettings.sites.dialog.name, { exact: true }).fill('X')
    await dialog.getByRole('button', { name: deSettings.sites.dialog.create }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText(deErrors.codes.HTTP_500)).toBeVisible()
    await shot(page, testInfo, 'site-create-failed-de-1280')
  })

  test('WHEN there are no sites THEN the create button is still offered', async ({ page }, testInfo) => {
    await openSites(page, { sites: [] })
    await expect(page.getByRole('button', { name: deSettings.sites.createButton })).toBeVisible()
    await shot(page, testInfo, 'sites-empty-de-1280')
  })

  test('WHEN an admin edits name and holiday state THEN a PATCH is sent', async ({ page }, testInfo) => {
    const requests = await openSites(page)
    await page.getByRole('button', { name: deSettings.sites.edit }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel(deSettings.sites.dialog.code, { exact: true })).toBeDisabled()
    await dialog.getByLabel(deSettings.sites.dialog.name, { exact: true }).fill('Wien Mitte')
    await dialog.getByLabel(deSettings.sites.dialog.street).fill('Ringstraße 1')
    await dialog.getByLabel(deSettings.sites.dialog.region).click()
    await page.getByRole('option', { name: 'Wien' }).click()
    await dialog.getByRole('button', { name: deSettings.sites.dialog.more }).click()
    await expect(dialog.getByLabel(deSettings.sites.dialog.timezone)).toBeVisible()
    await shot(page, testInfo, 'site-edit-dialog-de-1280')
    await dialog.getByRole('button', { name: deSettings.sites.dialog.save }).click()

    await expect(page.getByRole('cell', { name: 'Wien Mitte' })).toBeVisible()
    expect(requests.patches[0]).toMatchObject({
      name: 'Wien Mitte',
      addressStreet: 'Ringstraße 1',
      holidaySubdivisionCode: 'AT-9',
      timezone: 'Europe/Vienna',
    })
    expect(requests.flow.consoleErrors).toEqual([])
    expect(requests.flow.failedResponses).toEqual([])
  })

  test('WHEN an admin deactivates a site THEN a confirmation is required first', async ({ page }, testInfo) => {
    const requests = await openSites(page)
    await page.getByRole('button', { name: deSettings.sites.deactivate }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText(deSettings.sites.deactivateDialog.consequence)
    expect(requests.patches).toHaveLength(0)
    await shot(page, testInfo, 'site-deactivate-confirm-de-1280')
    await confirm.getByRole('button', { name: deSettings.sites.deactivateDialog.confirm }).click()
    await expect(page.getByRole('button', { name: deSettings.sites.reactivate })).toBeVisible()
    expect(requests.patches[0]).toEqual({ isActive: false })
    expect(requests.flow.consoleErrors).toEqual([])
    expect(requests.flow.failedResponses).toEqual([])
  })

  test('WHEN the UI is English THEN the create dialog is translated', async ({ page }, testInfo) => {
    await openSites(page)
    await page.getByRole('button', { name: DE_SHELL.user.accountEmail }).click()
    await page.getByTestId('language-option-en').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: enSettings.sites.createButton }).click()
    await expect(page.getByRole('heading', { name: enSettings.sites.dialog.createTitle })).toBeVisible()
    await shot(page, testInfo, 'site-create-dialog-en-1280')
  })

  test('WHEN the viewport is 375px THEN the dialog fits and targets are 44px', async ({ page }, testInfo) => {
    await openSites(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('button', { name: deSettings.sites.createButton }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const box = await dialog.getByRole('button', { name: deSettings.sites.dialog.create }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await shot(page, testInfo, 'site-create-dialog-de-375')
  })

  test('WHEN a non-admin opens the sites page THEN no write action is offered', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await openSites(page, { role: 'ACCOUNTING' })
    await expect(page.getByRole('button', { name: deSettings.sites.createButton })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deSettings.sites.edit })).toHaveCount(0)
    await expect(page).not.toHaveURL(/\/settings\/sites/)
    await shot(page, testInfo, 'sites-non-admin-no-write-de-1280')
  })
})
