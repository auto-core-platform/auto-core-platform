import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { A11Y_SMOKE_ROUTES } from './utils/a11y-smoke-routes'
import { expectNoCriticalA11yViolations, settleA11yPage } from './utils/a11y'
import { createMockFinanceSettings } from './utils/mock-factories'

const t = deFinance.dunning
const LEGAL_ENTITY = 'le-dun-1'

const notice = {
  customerId: 'cust-1',
  customerName: 'Muster GmbH',
  level: 1,
  outstandingTotal: '700.00',
  feeTotal: '40.00',
  feeWithheldCount: 0,
  hasCredit: false,
  positions: [
    {
      invoiceId: 'inv-1',
      invoiceNumber: 'RE-1001',
      invoiceDate: '2026-01-02',
      dueDate: '2026-01-16',
      daysOverdue: 30,
      level: 1,
      outstanding: '700.00',
      fee: '40.00',
    },
  ],
}

const record = {
  id: 'n-1',
  noticeNumber: 'MA-1',
  customerName: 'Muster GmbH',
  level: 1,
  noticeDate: '2026-02-15',
  total: '740.00',
  status: 'APPROVED',
  sentAt: null,
  sentChannel: null,
  cancelReason: null,
}

async function json(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
}

async function enableDunning(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-dunning-enabled', 'true'))
}

function smokeRoute(name: string) {
  const route = A11Y_SMOKE_ROUTES.find((candidate) => candidate.name === name)
  if (!route) throw new Error(`No a11y smoke route named "${name}"`)
  return route
}

async function screenshot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.use({ viewport: { width: 375, height: 812 } })

test('flag off: the Mahnwesen route does not exist', async ({ page }, testInfo) => {
  await smokeRoute('dunning').mock(page)
  await page.addInitScript(() => window.localStorage.removeItem('e2e-dunning-enabled'))
  await new AutoCorePage(page, 'dunning off').navigate('/finance/dunning')

  await expect(page.getByText(deCommon.notFound.title)).toBeVisible()
  await expect(page.getByRole('heading', { name: t.title })).toHaveCount(0)
  await screenshot(page, testInfo, 'dunning-flag-off-de-375')
})

for (const enabled of [false, true]) {
  test(`flag ${enabled ? 'on' : 'off'}: Cmd+K ${enabled ? 'offers' : 'does not offer'} Mahnwesen`, async ({ page }, testInfo) => {
    await smokeRoute('dunning').mock(page)
    if (!enabled) await page.addInitScript(() => window.localStorage.removeItem('e2e-dunning-enabled'))
    await json(page, '/api/search', { results: [] })
    await json(page, '/api/workshop/resources', [])
    await new AutoCorePage(page, 'dunning palette').navigate('/finance/dunning')
    await expect(page.getByText(enabled ? t.proposal.create : deCommon.notFound.title)).toBeVisible()

    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    // Positive control: the palette is filled before the absence of an entry counts.
    await palette.getByRole('combobox').fill(deNav.modules.receivables)
    await expect(palette.getByRole('option', { name: deNav.modules.receivables }).first()).toBeVisible()
    await palette.getByRole('combobox').fill(deNav.modules.dunning)
    await expect(palette.getByRole('option', { name: deNav.modules.dunning })).toHaveCount(enabled ? 1 : 0)
    await screenshot(page, testInfo, `dunning-palette-${enabled ? 'on' : 'off'}-de-375`)
  })
}

test('flag on: nothing is approved by loading or scrolling; approval shows count and total first', async ({ page }, testInfo) => {
  const approvals: unknown[] = []
  await smokeRoute('dunning').mock(page)
  await json(page, '/api/finance/dunning/proposal', {
    referenceDay: '2026-02-15',
    legalEntityId: LEGAL_ENTITY,
    notices: [notice],
    paymentTermMissing: [],
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/dunning/approve'), async (route) => {
    approvals.push(route.request().postDataJSON())
    await route.fulfill({ json: { approvalId: 'ap-1', notices: [{ id: 'n-1' }], dropped: [] } })
  })
  await new AutoCorePage(page, 'dunning').navigate('/finance/dunning')

  await page.getByRole('button', { name: t.proposal.create }).click()
  await expect(page.getByText('Muster GmbH')).toBeVisible()
  await page.mouse.wheel(0, 2000)
  await screenshot(page, testInfo, 'dunning-proposal-de-375')

  await page.getByRole('button', { name: t.approve.action }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('1 Mahnung')
  await expect(dialog).toContainText('740,00')
  expect(approvals).toHaveLength(0)
  await settleA11yPage(page)
  await expectNoCriticalA11yViolations(page)
  await screenshot(page, testInfo, 'dunning-approve-dialog-de-375')

  await dialog.getByRole('button', { name: t.approve.action }).click()
  await expect(page.getByRole('button', { name: t.approve.undo }).first()).toBeVisible()
  expect(approvals).toHaveLength(1)
})

test('notices: mark as sent asks for the channel', async ({ page }, testInfo) => {
  await enableDunning(page)
  await smokeRoute('dunning').mock(page)
  await json(page, '/api/finance/dunning/notices', [record])
  await new AutoCorePage(page, 'dunning').navigate('/finance/dunning')

  await page.getByRole('tab', { name: t.tabs.notices }).click()
  await page.getByRole('button', { name: t.notices.markSent }).click()

  await expect(page.getByRole('dialog').getByRole('combobox')).toBeVisible()
  await settleA11yPage(page)
  await expectNoCriticalA11yViolations(page)
  await screenshot(page, testInfo, 'dunning-mark-sent-de-375')
})

test('customer page: the history card sets a dunning block', async ({ page }, testInfo) => {
  const route = smokeRoute('customer detail')
  await enableDunning(page)
  await route.mock(page)
  await json(page, `/api/dunning/customers/cust-a11y-1/block`, { blocked: false, reason: null, blockUntil: null })
  await json(page, '/api/finance/dunning/notices', [record])
  await new AutoCorePage(page, 'customer').navigate(route.path)

  const card = page.getByTestId('dunning-card')
  await card.getByRole('button', { name: t.block.set }).click()

  await expect(page.getByRole('dialog').getByText(t.block.reason, { exact: true })).toBeVisible()
  await screenshot(page, testInfo, 'dunning-block-dialog-de-375')
})

test('finance settings: a consumer fee needs the AGB confirmation', async ({ page }, testInfo) => {
  const route = smokeRoute('settings: finance')
  await enableDunning(page)
  await route.mock(page)
  await json(page, '/api/finance/settings', { ...createMockFinanceSettings(), dunning_enabled: true })
  const level = (number: number) => ({
    level: number,
    days_after_due: 7 + number * 14,
    days_after_previous: null,
    payment_deadline_days: 7,
    min_amount: 0,
    fee_amount_private: 0,
    postage_amount_private: null,
    consumer_fee_agb_confirmed: false,
    fee_amount_company: null,
    text_de: 'Bitte zahlen Sie den offenen Betrag.',
    text_en: 'Please pay the open amount.',
  })
  await json(page, '/api/finance/dunning/settings', {
    b2b_flat_fee_enabled: false,
    b2b_flat_fee_amount: 40,
    levels: [level(0), level(1)],
  })
  await new AutoCorePage(page, 'settings').navigate(route.path)

  const first = page.getByTestId('dunning-level-1')
  await first.scrollIntoViewIfNeeded()
  await expect(first.getByText(t.settings.agbNotice)).toBeVisible()
  await expect(first.getByLabel(t.settings.privateFee)).toBeDisabled()
  await first.evaluate((element) => element.scrollIntoView({ block: 'start' }))
  await screenshot(page, testInfo, 'dunning-settings-de-375')
})
