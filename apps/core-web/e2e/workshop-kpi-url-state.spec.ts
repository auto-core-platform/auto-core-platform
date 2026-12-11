import { test, expect } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { collectBrowserErrors, KPI_SITE, mockWorkshopKpiApi } from './fixtures/workshop-kpi'

/** AUT-1987: the dashboard card links to the exact range/site; the report keeps its state in the URL. */
test.describe('AUT-1987: KPI report range in the URL', () => {
  test('WHEN the card link is clicked THEN the report opens the card range and site and keeps it on reload', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await mockWorkshopKpiApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
    await expect(card.getByRole('link', { name: '83,30 %' }).first()).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1987-dashboard-kpi-card-links-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('link', { name: workshopDe.kpi.reportLink }).click()
    await expect(page).toHaveURL(new RegExp(`from=2026-12-01&to=2026-12-06&siteId=${KPI_SITE.id}&groupBy=mechanic`))
    await expect(page.locator('#workshop-report-to')).toHaveValue('06.12.2026')
    await expect(page.locator('#workshop-report-site')).toHaveText(KPI_SITE.name)
    await expect(page.getByText('83,30 %').first()).toBeVisible()
    expect(requests.some((q) => q.get('from') === '2026-12-01' && q.get('to') === '2026-12-06' && q.get('siteId') === KPI_SITE.id && q.get('groupBy') === 'mechanic')).toBe(true)

    await page.reload()
    await expect(page.locator('#workshop-report-from')).toHaveValue('01.12.2026')
    await expect(page.locator('#workshop-report-site')).toHaveText(KPI_SITE.name)
    await testInfo.attach('aut1987-report-from-card-link-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN the previous-month value is clicked THEN the report opens the previous range', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockWorkshopKpiApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    await page.getByRole('link', { name: /Vormonat 1\.–6\./ }).first().click()
    await expect(page).toHaveURL(/from=2026-11-01&to=2026-11-06/)
    await expect(page.locator('#workshop-report-from')).toHaveValue('01.11.2026')
    await expect(page.locator('#workshop-report-site')).toHaveText(KPI_SITE.name)
    await expect(page.getByText('12,50 %').first()).toBeVisible()
    await testInfo.attach('aut1987-report-previous-month-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('WHEN a filter changed and the user leaves and goes Back THEN the report keeps the filter', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 900 })
    await mockWorkshopKpiApi(page, requests)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await page.locator('#workshop-report-to').fill('03.12.2026')
    await expect(page).toHaveURL(/to=2026-12-03/)

    await new AutoCorePage(page, '').navigate('/dashboard')
    await page.goBack()
    await expect(page).toHaveURL(/to=2026-12-03/)
    await expect(page.locator('#workshop-report-to')).toHaveValue('03.12.2026')
    await testInfo.attach('aut1987-report-back-keeps-filter-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the report is opened without parameters THEN it shows rolling 30 days', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 900 })
    await mockWorkshopKpiApi(page, requests)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await expect(page.locator('#workshop-report-from')).toHaveValue('07.11.2026')
    await testInfo.attach('aut1987-report-default-range-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
