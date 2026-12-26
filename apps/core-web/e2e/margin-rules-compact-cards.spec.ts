import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const copy = deSettings.marginRules

const base = {
  tenant_id: 't1',
  brand_id: null,
  brand: null,
  revenue_group_id: null,
  revenue_group: null,
  cost_min: null,
  cost_max: null,
  markup_percent: 20,
  use_supplier_rrp: false,
  rounding: 'NONE',
  is_active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const rules = [
  { ...base, id: 'r10', name: 'Kleinteile', priority: 10, cost_min: 0, cost_max: 10, markup_percent: 60 },
  { ...base, id: 'r20', name: 'Teile Standard', priority: 20, cost_min: 10, cost_max: 100, markup_percent: 35 },
  { ...base, id: 'r30', name: 'Alt (inaktiv)', priority: 30, is_active: false },
]

const partsGroup = {
  id: 'g1',
  code: 'WERK',
  name: 'Werkstattkunden',
  is_active: true,
  is_default: true,
  customer_count: 12,
  overlaps: [],
  rules: [{ id: 'pr1', sequence: 10, name: 'Alle Teile', basis: 'SALES_PRICE', discount_percent: 10 }],
}

async function openRules(page: Page, list: unknown[], partsGroups: unknown[] = []) {
  await mockCommonSettingsApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : list)),
  )
  await page.route(/\/api\/parts-(price-groups|groups|price-lists)(\?.*)?$/, (route) =>
    route.fulfill(json(route.request().url().includes('parts-price-groups') ? partsGroups : [])),
  )
  await new AutoCorePage(page, '').navigate('/settings/margin-rules')
}

for (const { width, height } of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
]) {
  test.describe(`Margin rules as cards (AUT-2180) at ${width}px`, () => {
    test.use({ viewport: { width, height }, hasTouch: true })

    test('rules are cards without sideways scrolling and actions are 44px targets', async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await openRules(page, rules)
      await expect(page.getByTestId('margin-rule-card')).toHaveCount(3)
      await expect(page.getByRole('table')).toHaveCount(0)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      for (const name of [/^Bearbeiten Kleinteile/, /^Löschen Kleinteile/]) {
        const box = await page.getByRole('button', { name }).boundingBox()
        expect(box?.width).toBeGreaterThanOrEqual(44)
        expect(box?.height).toBeGreaterThanOrEqual(44)
      }
      await expect(page.getByText(copy.activeRules.title, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: copy.priceJump.infoAria }).click()
      await expect(page.getByTestId('price-jump-description')).toHaveText(copy.priceJump.infoText)
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rules-cards-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('delete from the card asks for confirmation', async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await openRules(page, rules)
      await page.getByRole('button', { name: /^Löschen Kleinteile/ }).click()
      await expect(page.getByRole('alertdialog')).toBeVisible()
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rules-cards-delete-confirm-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('empty list shows the empty state', async ({ page }, testInfo) => {
      const problems = trackErrors(page)
      await openRules(page, [])
      await expect(page.getByText(copy.empty)).toBeVisible()
      await expect(page.getByTestId('margin-rule-card')).toHaveCount(0)
      expect(problems).toEqual([])
      await testInfo.attach(`margin-rules-cards-empty-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Parts price groups below the margin rules (AUT-4354) at 375px', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  test('lists the groups and their import without sideways scrolling', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await openRules(page, [], [partsGroup])
    await expect(page.getByTestId('parts-price-group-row')).toContainText('WERK · Werkstattkunden')
    await expect(page.getByTestId('parts-price-import')).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    expect(problems).toEqual([])
    // Tall enough that the fixed bars of the phone layout do not cover the section.
    await page.setViewportSize({ width: 375, height: 2200 })
    await testInfo.attach('parts-price-groups-settings-de-375', {
      body: await page.getByTestId('parts-pricing-section').screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 1400 })
    await page.getByRole('button', { name: 'Preisgruppe WERK bearbeiten' }).click()
    const dialog = page.getByRole('dialog', { name: 'Preisgruppe bearbeiten' })
    await expect(dialog.getByLabel('Regelname')).toHaveValue('Alle Teile')
    await testInfo.attach('parts-price-group-dialog-de-375', {
      body: await dialog.screenshot(),
      contentType: 'image/png',
    })
  })
})
