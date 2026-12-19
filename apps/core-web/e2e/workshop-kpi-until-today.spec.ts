import { test, expect } from '@playwright/test'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopKpiApi as mockApi } from './fixtures/workshop-kpi'

/** AUT-1968: KPIs stop at today; the dashboard card and the report say so. */
test.describe('AUT-1968: workshop KPIs up to today', () => {
  test('WHEN the dashboard opens on 06.12. THEN the card asks 01.-05.12. (through yesterday) and compares with 01.-05.11.', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/dashboard')

    const card = page.locator('div.rounded-xl').filter({ hasText: workshopDe.kpi.title }).last()
    await expect(card.getByText(/Vormonat 1\.–5\./)).toHaveCount(1)
    expect(requests.map((q) => `${q.get('from')}..${q.get('to')}`)).toEqual(
      expect.arrayContaining(['2026-12-01..2026-12-05', '2026-11-01..2026-11-05']),
    )
    await expect(card.getByTestId('kpi-as-of')).toHaveText('Stand: bis gestern (05.12.) · Vergleich: Vormonat 1.–5.')
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut1968-dashboard-kpi-card-until-today-de-1280', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN the report range ends in the future THEN it shows the until-today note (375px)', async ({ page }, testInfo) => {
    const requests: URLSearchParams[] = []
    await page.setViewportSize({ width: 375, height: 800 })
    await mockApi(page, requests)
    await new AutoCorePage(page, '').navigate('/workshop/reports/kpis')
    await page.locator('#workshop-report-to').fill('31.01.2027')

    await expect(page.getByTestId('kpi-until-today')).toHaveText('Kennzahlen bis heute (06.12., 08:00)')
    await testInfo.attach('aut1968-report-until-today-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
