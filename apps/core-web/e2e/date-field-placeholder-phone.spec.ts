import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { PHONE_WIDTHS, expectNoPageScroll } from './utils/phone-layout'

/** AUT-791 follow-up: the date placeholder "TT.MM.JJJJ" of the date filters is readable in full at 375 and 390px. */
const PLACEHOLDER = 'TT.MM.JJJJ'
const PAGES = [
  ['Reifenlager', '/workshop/tyre-storage'],
  ['Kostenvoranschläge', '/workshop/estimates'],
  ['Werkstatt-KPIs', '/workshop/reports/kpis'],
  ['Exportbereitschaft', '/finance/accounting-export-readiness'],
] as const

type FieldFit = { index: number; textAreaWidth: number; textWidth: number }

/** Placeholder text must fit in the input content box (calendar icon overlays right padding on phones). */
async function dateFieldFits(page: Page): Promise<FieldFit[]> {
  return page.evaluate((placeholder) => {
    return Array.from(
      document.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`),
    ).map((input, index) => {
      const style = getComputedStyle(input)
      const probe = document.createElement('span')
      probe.textContent = placeholder
      probe.style.cssText =
        'position:absolute;left:-9999px;visibility:hidden;white-space:nowrap;'
      probe.style.font = style.font
      probe.style.letterSpacing = style.letterSpacing
      probe.style.textTransform = style.textTransform
      document.body.appendChild(probe)
      const textWidth = probe.getBoundingClientRect().width
      probe.remove()
      const paddingLeft = parseFloat(style.paddingLeft)
      const paddingRight = parseFloat(style.paddingRight)
      const textAreaWidth = input.clientWidth - paddingLeft - paddingRight
      return { index, textAreaWidth, textWidth }
    })
  }, PLACEHOLDER)
}

test.describe('Date filter placeholders on a phone (AUT-791)', () => {
  for (const width of PHONE_WIDTHS) {
    for (const [name, path] of PAGES) {
      test(`${name} at ${width}px: every date placeholder fits`, async ({ page }) => {
        await page.setViewportSize({ width, height: 812 })
        // The export-readiness filters only render once a legal entity is loaded.
        await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
          route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([{ id: 'entity-1', name: 'Demo GmbH', code: 'DEMO', isActive: true }]),
          }),
        )
        await new AutoCorePage(page, '').navigate(path)
        const filterToggle = page.locator('[data-testid="estimate-filters-toggle"], [data-testid="tyre-filters-toggle"]')
        if (await filterToggle.isVisible()) {
          await filterToggle.click()
        }
        await expect(page.locator(`input[placeholder="${PLACEHOLDER}"]`).first()).toBeVisible()

        // The canvas measures with the font the page has loaded by now, not a fallback.
        await page.evaluate(() => document.fonts.ready)
        const fits = await dateFieldFits(page)
        expect(fits.length, 'date fields on the page').toBeGreaterThan(0)
        for (const fit of fits) {
          expect(
            fit.textAreaWidth,
            `date field ${fit.index}: ${Math.ceil(fit.textWidth)}px placeholder text`,
          ).toBeGreaterThanOrEqual(fit.textWidth)
        }
        await expectNoPageScroll(page)
      })
    }
  }
})
