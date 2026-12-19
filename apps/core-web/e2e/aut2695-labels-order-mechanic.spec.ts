import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2695: Beschriftungen und Formate in Auftrag, Aufgabenzeile und Mechaniker-Aufgabe (Szenarien 1 bis 4, R26, Anti-Kriterium). */
const ORDER_ID = 'WS-AUT-2695'
const vehicle = { make: 'Skoda', model: 'Octavia' }
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const part = { id: 'li-part', type: 'PART', itemNo: 'P-100', description: 'Ölfilter', qty: 1, unitPrice: 95, catalogItemId: null }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** Every input, textarea and select of the page has a non-empty accessible name (axe rule `label`). */
async function expectNoUnlabelledFields(page: Page) {
  const results = await new AxeBuilder({ page }).withRules(['label']).analyze()
  expect(results.violations.map((violation) => violation.nodes.map((node) => node.target.join(' ')))).toEqual([])
}

async function mockOrder(page: Page, lineItems: unknown[]) {
  const workshop = new WorkshopPOM(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(json(workshop.orderPayload(ORDER_ID, vehicle, lineItems))),
  )
  await workshop.gotoOrder(ORDER_ID)
  return workshop
}

for (const width of [375, 1280]) {
  test.describe(`AUT-2695 Auftrag und Aufgabe (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('Szenario 1: das Feld „Neue Aufgabe“ hat ein Label', async ({ page }, testInfo) => {
      await mockOrder(page, [])
      const field = page.getByRole('textbox', { name: deWorkshop.taskList.newTaskLabel, exact: true })
      await field.focus()
      await expect(field).toBeFocused()
      await field.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut2695-new-task-label-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Szenario 2: der Einzelpreis steht mit zwei Nachkommastellen im Feld', async ({ page }, testInfo) => {
      const workshop = await mockOrder(page, [part])
      await workshop.openTask('General Inspection')
      const price = page.getByRole('textbox', { name: deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', 'Ölfilter') })
      await expect(price).toHaveValue('95,00')
      await price.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }))
      await testInfo.attach(`aut2695-unit-price-two-decimals-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Szenario 3: eine Aufgabe ohne Zeilen zeigt keine Nullwerte', async ({ page }, testInfo) => {
      await mockOrder(page, [])
      const row = page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'General Inspection' }).first()
      await expect(row).toBeVisible()
      await expect(row.getByLabel(deWorkshop.taskList.noParts, { exact: true })).toHaveText('–')
      await expect(row.getByLabel(deWorkshop.taskList.noHours, { exact: true })).toHaveText('–')
      await expect(row).not.toContainText(/\b0\s*(Teile|Gebühren|Arbeit|Std\.)/)
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut2695-task-row-no-zero-values-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Szenario 4: Mechaniker und Arbeitsplatz stehen nur einmal, in „Auftragsinfo“', async ({ page }, testInfo) => {
      await mockOrder(page, [])
      const info = page
        .locator('div')
        .filter({ has: page.getByText(deWorkshop.orderHeader.orderInfo, { exact: true }) })
        .filter({ has: page.getByText(deWorkshop.orderHeader.assignedTech, { exact: true }) })
        .last()
      await expect(page.getByText(deWorkshop.orderHeader.orderInfo, { exact: true })).toHaveCount(1)
      await expect(page.getByText(deWorkshop.orderHeader.assignedTech, { exact: true })).toHaveCount(1)
      await expect(page.getByText(deWorkshop.orderHeader.bayLocation, { exact: true })).toHaveCount(1)
      await expect(info.getByText(deWorkshop.orderHeader.assignedTech, { exact: true })).toBeVisible()
      await expect(info.getByText(deWorkshop.orderHeader.bayLocation, { exact: true })).toBeVisible()
      await page.getByText(deWorkshop.orderHeader.orderInfo, { exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await testInfo.attach(`aut2695-order-info-single-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Anti-Kriterium: Auftragsdetail und Zeilen-Editor haben kein Eingabefeld ohne Label', async ({ page }, testInfo) => {
      const workshop = await mockOrder(page, [part])
      await workshop.openTask('General Inspection')
      await expect(page.getByRole('textbox', { name: deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', 'Ölfilter') })).toBeVisible()
      await expectNoUnlabelledFields(page)
      await testInfo.attach(`aut2695-order-no-unlabelled-field-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('R26: die Textarea „Diagnose & Notizen“ trägt den Namen der Überschrift, kein Feld ohne Label', async ({ page }, testInfo) => {
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
        route.fulfill(
          json({
            taskId: TASK_ID,
            taskTitle: 'Ölservice',
            taskStatus: 'IN_PROGRESS',
            mechanicNotes: '',
            orderId: 'order-1',
            orderNumber: 'WO-2026-0004',
            reportedComplaint: null,
            odometer: 80000,
            vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
            bay: null,
            sequence: 1,
            scheduledDate: null,
            lineItems: [],
            createdAt: '2026-08-27T10:00:00.000Z',
            updatedAt: '2026-08-27T10:00:00.000Z',
          }),
        ),
      )
      await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)
      const notes = page.getByRole('textbox', { name: deWorkshop.mechanic.taskDetail.diagnostics.title, exact: true })
      await expect(notes).toBeVisible()
      await expectNoUnlabelledFields(page)
      await notes.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut2695-mechanic-notes-labelled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
