import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_SETTINGS } from './helpers/de-settings'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock'
import {
  createMockAccountingExportPreview,
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
  createMockPurchaseBill,
  createMockVendor,
} from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

const DE_ENTITY = createMockLegalEntity({
  id: 'legal-entity-de-2885',
  name: 'Autohaus DE GmbH',
  country_iso: 'DE',
})

async function mockDatevProfileSettings(
  page: Page,
  overrides: { purchaseExpenseAccount?: string; datev?: Record<string, unknown> } = {},
) {
  let profile = createMockAccountingProfile({
    legal_entity_id: DE_ENTITY.id,
    is_enabled: true,
    profile_code: 'ACP-DATEV-DE-EUR-1',
    format_version: 'EXTF-700-Buchungsstapel-13',
    chart: 'SKR03',
    serializer_params: {
      purchaseExpenseAccount: overrides.purchaseExpenseAccount ?? '3200',
      datev: {
        purchaseTaxKeys: {
          intraCommunity19: '19',
          intraCommunity7: '18',
          reverseCharge19: '94',
          reverseCharge7: '91',
        },
        thirdCountryExpenseAccount: null,
        ...(overrides.datev ?? {}),
      },
    },
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockFinanceSettings()) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([DE_ENTITY]) }),
  )
  await page.route(
    AutoCorePage.apiRouteMatcher(`/api/legal-entities/${DE_ENTITY.id}/accounting-profile`),
    (route) => {
      if (route.request().method() === 'PUT' || route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        profile = {
          ...profile,
          version: profile.version + 1,
          serializer_params: (body.serializerParams as typeof profile.serializer_params) ?? profile.serializer_params,
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(profile) })
    },
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports/preview'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockAccountingExportPreview({ legalEntityId: DE_ENTITY.id })),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/accounting-exports'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
}

test.describe('AUT-2885: DATEV IG/RC/Drittland purchase tax keys', () => {
  for (const width of [1280, 375]) {
    test(`${width}px DE: DATEV profile shows pre-filled 19/18/94/91 with Vorschlag badges, one-time hint, and Drittland field`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      await mockDatevProfileSettings(page)

      await new AutoCorePage(page, DE_SETTINGS.tabs.finance).navigate('/settings/finance?subtab=accounting-export')

      const ig19 = page.getByLabel(deSettings.legalEntities.profile.datev.keys.intraCommunity19)
      await ig19.scrollIntoViewIfNeeded()
      await expect(ig19).toHaveValue('19')
      await expect(page.getByLabel(deSettings.legalEntities.profile.datev.keys.intraCommunity7)).toHaveValue('18')
      await expect(page.getByLabel(deSettings.legalEntities.profile.datev.keys.reverseCharge19)).toHaveValue('94')
      await expect(page.getByLabel(deSettings.legalEntities.profile.datev.keys.reverseCharge7)).toHaveValue('91')
      await expect(
        page.getByRole('textbox', { name: deSettings.legalEntities.profile.datev.thirdCountryExpenseAccount.label }),
      ).toBeVisible()
      await expect(page.getByTestId('datev-test-import-hint')).toContainText(
        deSettings.legalEntities.profile.datev.testImportHint,
      )
      await expect(page.getByText(deSettings.legalEntities.profile.datev.suggestedBadge)).toHaveCount(4)

      if (width < 600) {
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
        expect((await ig19.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      }

      await testInfo.attach(`datev-profile-purchase-keys-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      // Dismissing the one-time hint hides it and does not block inputs.
      const dismissBtn = page.getByRole('button', { name: deSettings.legalEntities.profile.datev.dismissHint })
      expect((await dismissBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await dismissBtn.click()
      await expect(page.getByTestId('datev-test-import-hint')).toHaveCount(0)
      await expect(ig19).toBeEnabled()

      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }

  test('1280px DE: warns when automatic tax account 3425 is combined with purchase tax keys', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = trackFlowErrors(page)
    await mockDatevProfileSettings(page, { purchaseExpenseAccount: '3425' })

    await new AutoCorePage(page, DE_SETTINGS.tabs.finance).navigate('/settings/finance?subtab=accounting-export')

    const warning = page.getByTestId('datev-automatic-account-warning')
    await warning.scrollIntoViewIfNeeded()
    await expect(warning).toContainText('3425')
    await testInfo.attach('datev-profile-automatic-account-warning-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    expect(errors.failedResponses).toEqual([])
    expect(errors.consoleErrors).toEqual([])
  })

  test('1280px DE: readiness shows blocked IG/Drittland bill when key or account is empty', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const { consoleErrors, failedResponses } = await mockAccountingReadinessPage(
      page,
      [
        {
          id: 'pi-ig-blocked',
          number: 'ER-2885-IG',
          kind: 'PURCHASE_INVOICE',
          date: '2026-12-10',
          partyName: 'EU Lieferant GmbH',
          grossTotal: '-40.00',
          href: '/purchase-bills/pi-ig-blocked',
          status: 'BLOCKED',
          blockerCode: 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING',
        },
      ],
      { session: { role: 'ADMIN' } },
    )

    await page.goto('/finance/accounting-export-readiness')
    await page.waitForLoadState('networkidle')

    const row = page.getByRole('row', { name: /ER-2885-IG/ })
    await expect(row.getByText(deFinance.accountingExportReadiness.blockers.PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING)).toBeVisible()
    await testInfo.attach('datev-readiness-empty-key-blocked-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    expect(failedResponses).toEqual([])
    expect(consoleErrors).toEqual([])
  })

  for (const width of [1280, 375]) {
    test(`${width}px DE: IG purchase bill line keeps 0% payable rate and offers 19% (default) or 7% export tax rate`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = trackFlowErrors(page)
      const vendor = createMockVendor({ id: 'vendor-de-2885', name: 'EU Teile BV' })
      const billId = 'bill-de-2885'
      const bill = createMockPurchaseBill({
        id: billId,
        vendor_invoice_number: 'RE-2885',
        vendor,
        status: 'DRAFT',
        total_amount: '40.00',
        lines: [
          {
            id: 'line-ig-2885',
            purchase_invoice_id: billId,
            purchase_order_item_id: null,
            description: 'EU Bremsbelag',
            quantity: '1.00',
            unit_price: '40.00',
            tax_rate: 0,
            tax_code: 'INTRA_COMMUNITY',
            export_tax_rate: 19,
            line_total: '40.00',
          },
        ],
      })

      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/tax-policy'), (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ country: 'DE', allowedRates: [19, 7, 0], defaultRate: 19 }),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${billId}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bill) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(vendor) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([vendor])) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${vendor.id}/unbilled-receipts`), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
      )

      await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate(`/purchase-bills/${billId}`)

      const exportRate = page.getByLabel(deFinance.columns.exportTaxRate).first()
      await exportRate.scrollIntoViewIfNeeded()
      await expect(exportRate).toHaveValue('19')
      await expect(exportRate.locator('option')).toHaveText(['19 %', '7 %'])
      await exportRate.selectOption('7')
      await expect(exportRate).toHaveValue('7')

      if (width < 600) {
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
        expect((await exportRate.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      }

      await testInfo.attach(`purchase-bill-ig-rate-picker-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      expect(errors.failedResponses).toEqual([])
      expect(errors.consoleErrors).toEqual([])
    })
  }
})
