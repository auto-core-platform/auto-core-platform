import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { createMockFinanceSettings, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { openTaskLineEditor } from './utils/workshop-line-editor'
import { setTaskStatus } from './utils/workshop-order-page'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/**
 * AUT-3871: declined or unconfirmed extra work asks before the order is completed or invoiced, and the warning shows as
 * soon as a position is added. The API is mocked; the server rules are covered by the core-api e2e spec.
 */

const ORDER_ID = 'order-aut-3871'
const ORDER_API = `/api/workshop/orders/${ORDER_ID}`
const COPY = { de: deWorkshop, en: enWorkshop } as const

const REFUSAL = {
  statusCode: 409,
  code: 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED',
  message: 'Extra work is not confirmed.',
  estimateNumber: 'KV-2026-0004',
  approvedGross: '323.88',
  currentGross: '611.88',
  declined: 'true',
}

const version = (number: number, status: string, gross: string) => ({
  id: `v${number}`,
  version: number,
  status,
  sent_at: '2026-10-10T08:05:00.000Z',
  total_gross: gross,
  approval: null,
})

function estimate(overrun: boolean) {
  return {
    id: 'est-aut-3871',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0004',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [version(1, 'APPROVED', '323.88'), version(2, 'DECLINED', '611.88')],
    current_total_gross: overrun ? '611.88' : '323.88',
    overrun_warning: overrun
      ? {
          total_over_threshold: true,
          new_work_lines: true,
          approved_total_gross: '323.88',
          current_total_gross: '611.88',
          threshold_pct: '10.00',
          new_line_count: 1,
          requires_customer_notice: true,
          notified_at: null,
          notified_amount_gross: null,
          customer_reaction: null,
          detected_at: '2026-10-10T09:00:00.000Z',
          notified_channel: null,
          note: null,
        }
      : null,
    send_enabled: true,
    overrun_threshold_pct: '10.00',
  }
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** AUT-4400: an extra part that left the shelf already. */
const ISSUED_LINE = {
  id: 'line-issued',
  type: 'PART',
  itemNo: 'BP-1',
  description: 'Bremsbelagsatz vorne',
  qty: 1,
  unitPrice: 240,
  catalogItemId: 'cat-1',
  consumedQty: 1,
}

/** A completed order has a line, else the draft button is locked (AUT-4066). */
function orderWith(
  status: 'IN_PROGRESS' | 'COMPLETED',
  lineItems: unknown[] = status === 'COMPLETED' ? [{ id: 'line-oil', type: 'PART', itemNo: 'OF-1', description: 'Ölfilter', qty: 1, unitPrice: 240 }] : [],
) {
  return createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-3871',
    status,
    tasks: [
      { id: 'TASK-1', title: 'Inspektion', done: false, status: 'IN_PROGRESS', lineItems, mechanicNotes: '' },
    ] as never,
  })
}

/** Server that refuses completion and the draft until one of the two ways was saved. */
async function mockGate(page: Page, status: 'IN_PROGRESS' | 'COMPLETED', options: { failResolution?: boolean; issuedPart?: boolean } = {}) {
  const resolutions: Array<Record<string, unknown>> = []
  const taskBodies: Array<Record<string, unknown>> = []
  const drafts: Array<Record<string, unknown>> = []
  const order = orderWith(status, options.issuedPart ? [ISSUED_LINE] : undefined)
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_API), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_API}/estimates`), (route) => route.fulfill(json({ data: [estimate(true)] })))
  await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_API}/communications`), (route) => route.fulfill(json({ data: [] })))
  await page.route(new RegExp(`${ORDER_API}/tasks/TASK-1(\\?.*)?$`), async (route) => {
    taskBodies.push(route.request().postDataJSON())
    await route.fulfill(resolutions.length > 0 ? json(orderWith('COMPLETED')) : json(REFUSAL, 409))
  })
  await page.route(/\/api\/invoices\/drafts(\?.*)?$/, async (route) => {
    drafts.push(route.request().postDataJSON())
    await route.fulfill(
      resolutions.length > 0 ? json({ id: 'inv-1', invoice_number: 'RE-D-12', status: 'DRAFT' }, 201) : json(REFUSAL, 409),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_API}/extra-work-resolution`), async (route) => {
    if (route.request().method() === 'GET') {
      const line = { line_id: ISSUED_LINE.id, task_id: 'TASK-1', description: ISSUED_LINE.description, movable: true }
      await route.fulfill(json({ split_invoicing_enabled: true, goodwill_payer_configured: true, issued_lines: options.issuedPart ? [line] : [] }))
      return
    }
    if (options.failResolution) {
      await route.fulfill(json({ statusCode: 409, code: 'WORKSHOP_ESTIMATE_LIMIT_NOT_POSSIBLE', message: 'no' }, 409))
      return
    }
    resolutions.push(route.request().postDataJSON())
    await route.fulfill(json({ mode: 'LIMIT_TO_APPROVED', total_gross: '323.88' }, 201))
  })
  return { resolutions, taskBodies, drafts }
}

/** Console errors other than the expected 409 refusals and unmocked side endpoints. */
function watchConsole(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !/409|502/.test(message.text())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  return problems
}

async function openOrder(page: Page, lang: 'de' | 'en', width: number) {
  await page.setViewportSize({ width, height: 812 })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, lang])
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

async function finishLastTask(page: Page, lang: 'de' | 'en') {
  await setTaskStatus(page, 'TASK-1', (lang === 'en' ? enEnums : deEnums).status.DONE)
  await page.getByRole('alertdialog').getByRole('button', { name: COPY[lang].orderDetail.finishOrder.confirm }).click()
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Workshop order: unconfirmed extra work (AUT-3871)', () => {
  for (const [lang, width] of [['de', 375], ['en', 1280]] as const) {
    test(`WHEN the last task is finished after a decline THEN the dialog names the amounts and limits by default (${lang}, ${width}px)`, async ({ page }, testInfo) => {
      const copy = COPY[lang].extraWork
      const server = await mockGate(page, 'IN_PROGRESS')
      const problems = watchConsole(page)
      await openOrder(page, lang, width)
      await finishLastTask(page, lang)

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(copy.declined)).toBeVisible()
      await expect(dialog.getByTestId('extra-work-amounts')).toContainText('323')
      await expect(dialog.getByTestId('extra-work-amounts')).toContainText('611')
      await expect(dialog.getByRole('radio', { name: copy.modes.LIMIT_TO_APPROVED })).toBeChecked()
      if (width === 375) {
        await expectNoPageScroll(page)
        // A radio's target is its whole 44 px row, not the dot.
        for (const row of await dialog.locator('form label:has(input[type=radio])').all()) {
          expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(43.5)
        }
        expect(await controlsShorterThan44(dialog.locator('form'))).toEqual([expect.stringMatching(/^input\[\] 16x16$/), expect.stringMatching(/^input\[\] 16x16$/)])
      }
      // The preselected way has the focus, so no hint tooltip covers the decline text or the amounts.
      await expect(dialog.getByRole('radio', { name: copy.modes.LIMIT_TO_APPROVED })).toBeFocused()
      await expect(page.getByRole('tooltip')).toHaveCount(0)
      await shot(page, testInfo, `aut-3871-extra-work-dialog-${lang}-${width}`)

      await dialog.getByRole('button', { name: copy.confirm }).click()

      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(server.resolutions).toEqual([{ mode: 'LIMIT_TO_APPROVED' }])
      await expect.poll(() => server.taskBodies.length).toBe(2)
      expect(problems).toEqual([])
    })
  }

  test('WHEN an extra part is issued THEN the dialog offers goodwill or internal cost and links to the line (de, 375px)', async ({ page }, testInfo) => {
    const copy = COPY.de.extraWork
    const server = await mockGate(page, 'IN_PROGRESS', { issuedPart: true })
    const problems = watchConsole(page)
    await openOrder(page, 'de', 375)
    await finishLastTask(page, 'de')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('radio', { name: 'Intern' })).toBeChecked()
    await expect(dialog.getByRole('radio', { name: 'Kulanz' })).toBeVisible()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(copy.issued.reasonMissing)
    await expectNoPageScroll(page)
    const link = dialog.getByRole('link', { name: /Entnahme zurücknehmen/ })
    await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await shot(page, testInfo, 'aut-4400-issued-part-dialog-de-375')

    await link.click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    const row = page.locator(`[data-line-item-id="${ISSUED_LINE.id}"]`)
    await expect(row).toBeFocused()
    await expect(row).toBeInViewport()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}$`))
    await shot(page, testInfo, 'aut-4400-issued-line-revealed-de-375')
    expect(server.resolutions).toEqual([])
    expect(problems).toEqual([])
  })

  test('WHEN the customer agreed THEN name, date, time, channel and amount are required and sent (de, 375px)', async ({ page }, testInfo) => {
    const copy = COPY.de.extraWork
    const server = await mockGate(page, 'IN_PROGRESS')
    await openOrder(page, 'de', 375)
    await finishLastTask(page, 'de')

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: copy.modes.CUSTOMER_AGREED }).check()
    await expect(dialog.getByRole('button', { name: copy.confirm })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(copy.fieldsMissing)
    await expect(dialog.getByLabel(copy.amount)).toHaveValue('611,88')
    await dialog.getByLabel(copy.name).fill('Erika Musterfrau')
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'aut-3871-consent-filled-de-375')

    await dialog.getByRole('button', { name: copy.confirm }).click()

    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(server.resolutions[0]).toMatchObject({
      mode: 'CUSTOMER_AGREED',
      agreed_by_name: 'Erika Musterfrau',
      channel: 'PHONE',
      amount_gross: '611.88',
    })
    expect(server.resolutions[0].agreed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  test('WHEN the invoice draft is refused THEN the dialog asks and the draft is created afterwards (de)', async ({ page }, testInfo) => {
    const server = await mockGate(page, 'COMPLETED')
    await openOrder(page, 'de', 1280)
    await page.getByRole('button', { name: 'Abrechnung', exact: true }).click()
    await page.getByRole('button', { name: 'Rechnungsentwurf anlegen' }).click()

    const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('extra-work-amounts') })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(COPY.de.extraWork.declined)).toBeVisible()
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await shot(page, testInfo, 'aut-3871-extra-work-invoice-draft-de-desktop')
    await dialog.getByRole('button', { name: COPY.de.extraWork.confirm }).click()

    await expect.poll(() => server.drafts.length).toBe(2)
    expect(server.resolutions).toEqual([{ mode: 'LIMIT_TO_APPROVED' }])
  })

  test('WHEN saving the answer fails THEN the error shows and the dialog stays (de)', async ({ page }, testInfo) => {
    const server = await mockGate(page, 'IN_PROGRESS', { failResolution: true })
    await openOrder(page, 'de', 1280)
    await finishLastTask(page, 'de')

    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: COPY.de.extraWork.confirm }).click()

    await expect(page.getByText('Begrenzen nicht möglich. Positionen anpassen oder Zustimmung erfassen.')).toBeVisible()
    await expect(dialog).toBeVisible()
    expect(server.taskBodies).toHaveLength(1)
    // The toast slides in: wait until it is fully there.
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await shot(page, testInfo, 'aut-3871-resolution-failed-de-desktop')
  })

  test('WHEN a position takes the order over the threshold THEN the warning shows at once (de, 375px)', async ({ page }, testInfo) => {
    const base = orderWith('IN_PROGRESS')
    let order = base
    let added = false
    await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_API}/tasks/TASK-1/line-items`), async (route) => {
      const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> }
      added = true
      order = {
        ...base,
        tasks: base.tasks.map((task) => ({
          ...task,
          lineItems: body.items.map((item, index) => ({ id: `line-${index}`, catalogItemId: null, ...item, unitPrice: 240 })),
        })) as never,
      }
      await route.fulfill(json(order))
    })
    const problems = watchConsole(page)
    await openTaskLineEditor(page, base, { width: 375, height: 812, lang: 'de', taskTitle: 'Inspektion', getOrder: () => order })
    await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_API}/estimates`), (route) => route.fulfill(json({ data: [estimate(added)] })))

    await page.getByRole('combobox', { name: COPY.de.taskLineEditor.searchPlaceholder }).fill('Bremsen')
    await page.getByRole('option', { name: '„Bremsen“ als Arbeit hinzufügen' }).click()
    await page.getByRole('textbox', { name: COPY.de.taskLineEditor.newRateAria }).fill('240')
    await page.getByRole('button', { name: COPY.de.taskLineEditor.add }).click()

    await expect(page.getByText('€ 288,00 über der Freigabe')).toBeVisible()
    await expect(page.getByText(COPY.de.extraWork.warning.action)).toBeVisible()
    // The toast slides in: wait until it is fully there.
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await shot(page, testInfo, 'aut-3871-warning-on-add-de-375')
    expect(problems).toEqual([])
  })
})

test('WHEN the finance settings are opened THEN the threshold shows 10 % and can be changed (de, 375px)', async ({ page }, testInfo) => {
  const copy = deSettings.finance.estimateOverrun
  const patches: Array<Record<string, unknown>> = []
  let threshold = '10.00'
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      patches.push(body)
      threshold = Number(body.estimate_overrun_threshold_pct).toFixed(2)
    }
    await route.fulfill(json({ ...createMockFinanceSettings(), estimate_overrun_threshold_pct: threshold }))
  })
  const problems = watchConsole(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, 'de'])
  await new AutoCorePage(page, 'Settings').navigate('/settings/finance')

  const card = page.getByTestId('estimate-overrun-settings')
  const select = card.getByRole('combobox', { name: copy.label })
  await expect(select).toHaveText('10 %')
  await card.scrollIntoViewIfNeeded()
  await expectNoPageScroll(page)
  expect((await select.boundingBox())?.height).toBeGreaterThanOrEqual(43.5)
  await shot(page, testInfo, 'aut-3871-threshold-setting-de-375')

  await select.click()
  await page.getByRole('option', { name: '5 %' }).click()

  await expect(select).toHaveText('5 %')
  expect(patches).toEqual([{ estimate_overrun_threshold_pct: 5 }])
  expect(problems).toEqual([])
})
