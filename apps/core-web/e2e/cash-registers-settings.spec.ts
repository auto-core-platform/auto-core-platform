import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'

const t = deSettings.cashRegisters

const SITE = {
  id: 'site-1',
  code: 'MUC',
  name: 'München',
  is_active: true,
  legal_entity_id: 'legal-entity-1',
  legal_entity: { id: 'legal-entity-1', name: 'Beispiel GmbH', country_iso: 'DE' },
}

/** The same site as the user's own one: the tab offers no other (AUT-4932). */
const OWN_SITE = { id: SITE.id, code: SITE.code, name: SITE.name, legalEntityId: SITE.legal_entity_id }

test.describe('Cash registers setup (AUT-4488)', () => {
  // Touch: a toast that opens under a resting mouse pointer never closes and covers the next button.
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  test('WHEN an admin creates a register for a German site THEN it is listed as test register awaiting setup', async ({
    page,
  }, testInfo) => {
    const registers: unknown[] = []
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [OWN_SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: [SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { registers, blocker: null, limits: { smallExpense: 100, countDifference: 10 } } })
      const { name } = route.request().postDataJSON() as { name: string }
      const register = {
        id: 'register-1',
        siteId: SITE.id,
        name,
        country: 'DE',
        env: 'TEST',
        state: 'PENDING_SETUP',
        serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
        createdAt: new Date().toISOString(),
      }
      registers.push(register)
      return route.fulfill({ status: 201, json: register })
    })

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await expect(page.getByText(t.empty)).toBeVisible()

    await page.getByRole('button', { name: t.createButton }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(t.name).fill('Kassa Werkstatt')
    await testInfo.attach('cash-register-create-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: t.create, exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Kassa Werkstatt' })).toBeVisible()
    await expect(page.getByText(t.state.PENDING_SETUP)).toBeVisible()
    await expect(page.getByText(t.env.TEST)).toBeVisible()
    await expect(dialog).toBeHidden()

    await testInfo.attach('cash-register-created-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN an admin sets up a German register THEN it shows the TSE serial and the tax office data', async ({
    page,
  }, testInfo) => {
    const register = {
      id: 'register-1',
      name: 'Kassa Werkstatt',
      country: 'DE',
      env: 'TEST',
      state: 'PENDING_SETUP',
      serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
      startCheck: null,
      tse: undefined as object | undefined,
    }
    const tseSerial = '4f1c2b9a8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a'
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [OWN_SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: [SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) =>
      route.fulfill({
        json: { registers: [register], blocker: null, country: 'DE', limits: { smallExpense: 100, countDifference: 10 } },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/setup'), (route) => {
      register.state = 'ACTIVE'
      register.tse = { serialNumber: tseSerial, endPending: false }
      return route.fulfill({ json: register })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/tax-report'), (route) =>
      route.fulfill({
        json: {
          companyName: 'Beispiel GmbH',
          taxNumber: '143/123/45678',
          vatId: 'DE123456789',
          companyAddress: 'Musterstraße 1, 80331 München',
          siteName: SITE.name,
          siteAddress: 'Musterstraße 1, 80331 München',
          units: [{ serialNumber: tseSerial, certificationId: 'BSI-K-TR-0000-2026', acquiredAt: '2026-12-01T10:00:00.000Z', endedAt: null }],
          registers: [{ name: register.name, serialNumber: register.serialNumber, acquiredAt: '2026-12-01T10:00:00.000Z', endedAt: null }],
        },
      }),
    )

    const file = { month: null, from: '2026-01-01', to: '2026-12-01', failure: null, createdAt: '2026-12-01T10:00:00.000Z' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-register-exports'), (route) =>
      route.fulfill({
        json: {
          closings: [],
          failedFiles: [],
          nextCursor: null,
          files: [
            { ...file, id: 'file-1', kind: 'DSFINVK', state: 'READY', checksum: 'ab'.repeat(32) },
            { ...file, id: 'file-2', kind: 'TSE', state: 'REQUESTED', checksum: null },
          ],
        },
      }),
    )

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await page.getByRole('button', { name: t.setUp, exact: true }).click()
    await expect(page.getByText(t.state.ACTIVE)).toBeVisible()
    await expect(page.getByText(tseSerial)).toBeVisible()
    await page.getByRole('button', { name: t.taxReport.open }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('BSI-K-TR-0000-2026')).toBeVisible()
    // Long serial numbers wrap on a phone.
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)

    await testInfo.attach('german-register-tax-office-data-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await page.getByRole('button', { name: t.taxExport.open }).click()
    await expect(dialog.getByRole('button', { name: new RegExp(`^${t.taxExport.download}`) })).toBeVisible()
    await expect(dialog.getByText(t.taxExport.preparing)).toBeVisible()
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await testInfo.attach('german-register-audit-export-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN an admin opens users and limits of a register THEN both dialogs fit a phone', async ({ page }, testInfo) => {
    const register = {
      id: 'register-1',
      name: 'Kassa Werkstatt',
      env: 'TEST',
      state: 'PENDING_SETUP',
      serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
    }
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [OWN_SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: [SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) =>
      route.fulfill({
        json: { registers: [register], blocker: null, limits: { smallExpense: 100, countDifference: 10 } },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/users'), (route) =>
      route.fulfill({
        json: {
          userIds: ['user-1'],
          candidates: [
            { id: 'user-1', name: 'Anna Berger' },
            { id: 'user-2', name: 'Maximilian Obermaier-Hinterseer' },
          ],
          ineligible: [],
        },
      }),
    )

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await page.getByRole('button', { name: `${t.users.button}: ${register.name}` }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: 'Anna Berger' })).toBeChecked()
    await testInfo.attach('cash-register-users-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: t.limits.edit }).click()
    await expect(dialog.getByLabel(t.limits.smallExpense)).toHaveValue('100,00')
    await testInfo.attach('cash-limits-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN FinanzOnline does not confirm the start receipt THEN the register takes no payment and says why', async ({
    page,
  }, testInfo) => {
    const register = {
      id: 'register-1',
      siteId: SITE.id,
      name: 'Kassa Werkstatt',
      country: 'AT',
      env: 'TEST',
      state: 'PENDING_SETUP',
      serialNumber: null,
      startCheck: null as string | null,
      createdAt: new Date().toISOString(),
    }
    let finanzOnlineVerifiedAt: string | null = null
    await page.addInitScript(() => {
      window.print = () => {
        document.body.dataset.printed = 'true'
      }
    })
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/receipts/receipt-1/printed'), (route) =>
      route.fulfill({ json: {} }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [OWN_SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
      route.fulfill({ json: [{ ...SITE, legal_entity: { ...SITE.legal_entity, country_iso: 'AT' } }] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) =>
      route.fulfill({
        json: {
          registers: [register],
          blocker: null,
          country: 'AT',
          finanzOnlineVerifiedAt,
          limits: { smallExpense: 100, countDifference: 10 },
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/finanzonline'), (route) => {
      finanzOnlineVerifiedAt = new Date().toISOString()
      return route.fulfill({ json: { verifiedAt: finanzOnlineVerifiedAt } })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/setup'), (route) => {
      register.startCheck = 'FAILED'
      return route.fulfill({ json: register })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/receipts'), (route) =>
      route.fulfill({
        json: [
          {
            id: 'receipt-1',
            type: 'INITIALIZATION',
            check: 'FAILED',
            receiptNumber: '1',
            signedAt: new Date().toISOString(),
            companyName: 'Beispiel GmbH',
            registerName: register.name,
            registerNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
            qrCodeData: '_R1-AT1_ACP_1_2030-01-01T10:00:00_0,00_0,00_0,00_0,00_0,00_abc=_def_ghi=_jkl=',
            printedAt: null,
          },
        ],
      }),
    )

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await expect(page.getByRole('button', { name: t.setUp })).toBeDisabled()
    await page.getByRole('button', { name: t.finanzOnline.enter }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(t.finanzOnline.participantId).fill('123456789012')
    await dialog.getByLabel(t.finanzOnline.userId).fill('kassauser')
    await dialog.getByLabel(t.finanzOnline.pin).fill('geheim-pin')
    await testInfo.attach('finanzonline-user-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: t.finanzOnline.send }).tap()
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: t.setUp }).tap()
    await expect(page.getByText(t.startCheck.failed)).toBeVisible()
    await testInfo.attach('cash-register-at-check-failed-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: t.receipt.open }).tap()
    await expect(dialog.getByText(t.receipt.type.INITIALIZATION)).toBeVisible()
    await expect(dialog.getByText(t.receipt.result.FAILED)).toBeVisible()
    await testInfo.attach('register-receipts-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await dialog.getByRole('button', { name: t.receipt.print }).tap()
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'true')
    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByTestId('register-receipt-print')
    await expect(sheet.getByText(t.receipt.result.FAILED)).toBeVisible()
    await expect(sheet.locator('canvas')).toBeVisible()
    // A canvas gets its width only once the QR code is drawn.
    await expect(sheet.locator('canvas')).toHaveAttribute('width', /^\d+$/)
    await expect(dialog).toBeHidden()
    // The sheet starts at the top of the document; the screenshot shows only the scrolled viewport.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(sheet).toBeInViewport({ ratio: 1 })
    await testInfo.attach('register-receipt-print-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.emulateMedia({ media: 'screen' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: t.decommission }).tap()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await testInfo.attach('cash-register-decommission-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a register owes its annual receipt THEN the card warns and the export of a period downloads the data log', async ({
    page,
  }, testInfo) => {
    const register = {
      id: 'register-1',
      name: 'Kassa Werkstatt',
      country: 'AT',
      env: 'TEST',
      state: 'ACTIVE',
      serialNumber: 'ACP-0f8b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
      startCheck: 'OK',
      duties: {
        annualReceipt: { year: 2026, check: 'PENDING', overdue: true },
        missingMonths: ['2026-05'],
        receiptFailure: null,
        receiptFailedAt: null,
        exportFailure: 'PROVIDER',
        exportFailedAt: '2027-01-16T08:00:00.000Z',
      },
    }
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [OWN_SITE] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
      route.fulfill({ json: [{ ...SITE, legal_entity: { ...SITE.legal_entity, country_iso: 'AT' } }] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers'), (route) =>
      route.fulfill({
        json: {
          registers: [register],
          blocker: null,
          country: 'AT',
          finanzOnlineVerifiedAt: '2026-12-01T10:00:00.000Z',
          limits: { smallExpense: 100, countDifference: 10 },
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/cash-registers/register-1/data-export'), (route) =>
      route.fulfill({
        body: '{"Belege-Gruppe":[]}',
        contentType: 'application/json',
        headers: { 'Content-Disposition': 'attachment; filename="dep-test.json"' },
      }),
    )

    await new AutoCorePage(page, '').navigate('/settings/cash-registers')
    await expect(page.getByRole('alert')).toContainText('05.2026')
    await testInfo.attach('cash-register-duty-warnings-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: t.export.open, exact: true }).tap()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: t.export.log })).toBeEnabled()
    await testInfo.attach('register-export-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    const download = page.waitForEvent('download')
    await dialog.getByRole('button', { name: t.export.log }).tap()
    expect((await download).suggestedFilename()).toBe('dep-test.json')
  })
})
