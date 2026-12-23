import { test, expect } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { kpiEmptyTurnover, kpiRow, openMockedKpiReport } from './helpers/workshop-kpi-mock'

/** AUT-1985: every KPI column and tile explains itself (formula + source), "Gebucht" is "Gestempelt (Aufträge)", page description removed (AUT-2456). */
const totals = kpiRow('total', null, { fees_net_revenue: '0.00' })
const report = {
  data: [kpiRow('m1', 'Florian Brandl', { fees_net_revenue: '0.00' })],
  totals,
  meta: { from: '2026-11-07', to: '2026-12-06', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_orders: [], groupBy: 'mechanic' },
  parts_turnover: kpiEmptyTurnover,
}

test.describe('AUT-1985: KPI explanations', () => {
  test('WHEN the report opens THEN no subtitle is shown and "Gebucht" is renamed (1280)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openMockedKpiReport(page, report)

    await expect(page.getByText(/Auslastung und Leistungsgrad\./)).toHaveCount(0)
    const header = page.getByRole('columnheader', { name: /Gestempelt \(Aufträge\)/ })
    await header.scrollIntoViewIfNeeded()
    await expect(header).toBeInViewport()
    await expect(page.getByRole('table').first().getByText('Gebucht')).toHaveCount(0)
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1985-kpi-no-subtitle-renamed-column-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN keyboard focus reaches a tile info icon THEN the formula shows (375)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await openMockedKpiReport(page, report)

    const ordersHint = page.getByTestId('kpi-tile-orders-hint')
    await ordersHint.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Aufträge/ })).toContainText('fakturierter oder abgeschlossener Aufträge')
    await page.keyboard.press('Escape')
    // Closing hands the focus back to its icon a moment later; focusing the next icon before that would lose the focus again.
    await expect(ordersHint).toBeFocused()
    const laborNetHint = page.getByTestId('kpi-tile-laborNet-hint')
    await laborNetHint.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Arbeit netto/ })).toContainText('Netto-Arbeitserlös')
    await page.keyboard.press('Escape')
    await expect(laborNetHint).toBeFocused()
    await page.getByTestId('kpi-tile-utilisation-hint').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Auslastung/ })).toContainText('gestempelte Zeit ÷ verfügbare Zeit')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1985-kpi-utilisation-formula-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the card layout formulas hint is opened THEN column formulas show incl. fees in Ø Netto/Auftrag (375)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    await openMockedKpiReport(page, report)

    await page.getByTestId('kpi-cards-hint').scrollIntoViewIfNeeded()
    await page.getByTestId('kpi-cards-hint').click()
    const dialog = page.getByRole('dialog', { name: /Erklärung: Kennzahlen/ })
    await expect(dialog).toContainText('Leistungsgrad = fakturierte Stunden ÷ gestempelte Zeit, ab 1 h gestempelt.')
    await expect(dialog).toContainText('Arbeit + Teile + Gebühren')
    await expect(dialog).toContainText('ohne Stempel-Ende')
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut1985-kpi-cards-formulas-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the table column hints are opened THEN Auslastung, Leistungsgrad and Lagerumschlag formulas show (1280)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openMockedKpiReport(page, report)

    await page.getByTestId('kpi-hint-utilisation').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: /Erklärung: Auslastung/ })).toContainText('gestempelte Zeit ÷ verfügbare Zeit')
    await page.keyboard.press('Escape')
    await page.getByTestId('kpi-hint-productivity').click()
    await expect(page.getByText('Leistungsgrad = fakturierte Stunden ÷ gestempelte Zeit, ab 1 h gestempelt.')).toBeVisible()
    await testInfo.attach('aut1985-kpi-productivity-formula-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await page.getByTestId('kpi-hint-turnover').click()
    await expect(page.getByText(/Umschlag = Verbrauchskosten/)).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
  })
})

/** AUT-3942: the Leistungsgrad hint states how hours of a shared task are split. */
const splitTexts = [
  { lang: 'de', dialog: /Erklärung: Kennzahlen/, rule: 'Mehrere an einer Aufgabe: Aufteilung nach gestempelter Zeit, ohne Stempel nach Zuweisung.' },
  { lang: 'en', dialog: /Explanation: metrics/, rule: 'Several on one task: split by clocked time, without clocked time by assignment.' },
]
const splitRow = (id: string, name: string, hours: string, revenue: string) =>
  kpiRow(id, name, { clocked_hours: hours, sold_hours: hours, labor_net_revenue: revenue, productivity_percent: '100.00' })

test.describe('AUT-3942: hours of a shared task follow clocked time', () => {
  for (const { lang, dialog, rule } of splitTexts) {
    test(`WHEN the Leistungsgrad explanation is opened THEN the split rule shows (${lang}, 375)`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      if (lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      await page.setViewportSize({ width: 375, height: 900 })
      await openMockedKpiReport(page, report)

      await page.getByTestId('kpi-cards-hint').scrollIntoViewIfNeeded()
      await page.getByTestId('kpi-cards-hint').click()
      await expect(page.getByRole('dialog', { name: dialog })).toContainText(rule)
      await page.waitForLoadState('networkidle')
      expect(errors, 'no console, page or API errors').toEqual([])
      await testInfo.attach(`aut3942-kpi-split-rule-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN Florian clocked 3 h and Lukas 1 h THEN the rows show 3,00 and 1,00 invoiced hours (1280)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await openMockedKpiReport(page, {
      ...report,
      data: [splitRow('florian', 'Florian', '3.00', '300.00'), splitRow('lukas', 'Lukas', '1.00', '100.00')],
      totals: kpiRow('total', null, { clocked_hours: '4.00', sold_hours: '4.00', labor_net_revenue: '400.00', productivity_percent: '100.00', fees_net_revenue: '0.00' }),
    })

    const table = page.getByRole('table').first()
    await expect(table.getByRole('row', { name: /Florian/ })).toContainText('3,00')
    await expect(table.getByRole('row', { name: /Lukas/ })).toContainText('1,00')
    await table.scrollIntoViewIfNeeded()
    await page.waitForLoadState('networkidle')
    expect(errors, 'no console, page or API errors').toEqual([])
    await testInfo.attach('aut3942-kpi-split-rows-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
