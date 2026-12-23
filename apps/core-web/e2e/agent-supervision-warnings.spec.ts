import { test, expect, type Page } from '@playwright/test'
import { agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'
import { DE_AGENT } from './helpers/de-agent'
import { AutoCorePage } from './pom/AutoCorePage'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2806: a proposal with a preview warning is named loudly, confirmed consciously and left out of bulk approval. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const MILEAGE = 'Mileage decreased compared to current recorded value'
const VEHICLE = { id: '22222222-bbbb-4bbb-8bbb-222222222222', label: 'VW Golf · W 123 AB' }

const vehicleUpdate = (id: string, after: number, warned: boolean): ProposalFixture =>
  ({
    ...agentProposal(id, { actionType: 'vehicle.update', payload: { vehicle_id: VEHICLE.id, changes: { mileage_km: after } }, order: null }),
    subject_context: { customer: null, holder: null, vehicle: VEHICLE, order: null, invoice: null, bay_name: null, customer_current: null },
    preview_json: {
      preview: {
        diff: [{ field: 'mileage_km', before: '35120', after: String(after), ...(warned ? { warning: MILEAGE } : {}) }],
        warnings: warned ? [MILEAGE] : [],
      },
    },
  }) as ProposalFixture

const LOWER = vehicleUpdate('11111111-1111-4111-8111-111111111111', 55, true)
const HIGHER = vehicleUpdate('22222222-2222-4222-8222-222222222222', 55000, false)

async function open(page: Page, initial: ProposalFixture[], approveStatus = 200) {
  let pending = initial
  const approvals: string[] = []
  const batches: string[][] = []
  await page.route(/\/api\/agent-proposals\/[^/]+\/approve$/, async (route) => {
    const id = route.request().url().split('/').at(-2) ?? ''
    approvals.push(id)
    if (approveStatus === 200) pending = pending.filter((item) => item.id !== id)
    await route.fulfill(json(approveStatus === 200 ? {} : { message: 'nope' }, approveStatus))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/batch-apply'), async (route) => {
    const ids: string[] = route.request().postDataJSON().ids
    batches.push(ids)
    pending = pending.filter((item) => !ids.includes(item.id))
    await route.fulfill(json({ results: ids.map((id) => ({ id, status: 'applied' })) }))
  })
  // Strg+K loads workshop resources for its context actions.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await openSupervision(page, () => pending)
  return { approvals, batches }
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
  const size = viewport.width
  test(`WHEN the mileage drops to 55 THEN a warning stands above the buttons and approving needs a confirmation (${size}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    const errors = watchErrors(page)
    const mocks = await open(page, [LOWER])

    const card = page.getByTestId(`proposal-card-${LOWER.id}`)
    const box = card.getByTestId(`proposal-warnings-${LOWER.id}`)
    const approve = card.getByTestId(`approve-btn-${LOWER.id}`)
    await expect(box).toContainText('35.120 km → 55 km: Kilometerstand ist niedriger')
    await expect(approve).toContainText('Trotzdem übernehmen')
    const boxBounds = await box.boundingBox()
    const buttonBounds = await approve.boundingBox()
    expect(boxBounds!.y + boxBounds!.height).toBeLessThanOrEqual(buttonBounds!.y)
    await testInfo.attach(`agent-warning-card-de-${size}`, { body: await page.screenshot(), contentType: 'image/png' })

    await approve.click()
    const dialog = page.getByTestId('confirm-warning-dialog')
    await expect(dialog).toContainText('35.120 km → 55 km')
    await expect(dialog).toContainText('VW Golf')
    expect(mocks.approvals).toEqual([])
    if (size === 375) {
      await expectNoPageScroll(page)
      expect(await controlsShorterThan44(dialog), 'controls under 44px').toEqual([])
    }
    await testInfo.attach(`agent-warning-confirm-de-${size}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('confirm-warning-btn').click()
    await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
    expect(mocks.approvals).toEqual([LOWER.id])
    expect(errors).toEqual([])
  })
}

test('WHEN a warned proposal is approved from Strg+K THEN the same confirmation asks first', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = watchErrors(page)
  const mocks = await open(page, [LOWER])
  await expect(page.getByTestId(`approve-btn-${LOWER.id}`)).toBeVisible()

  await page.keyboard.press('Control+k')
  await page.getByRole('option', { name: new RegExp(DE_AGENT.approvals.approveProposalAction) }).first().click()
  await page.getByRole('option').filter({ hasText: 'Fahrzeugdaten' }).first().click()

  await expect(page.getByTestId('confirm-warning-dialog')).toContainText('35.120 km → 55 km')
  expect(mocks.approvals).toEqual([])
  await testInfo.attach('agent-warning-palette-confirm-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN warned and clean proposals are approved in bulk THEN the warned one is skipped and named', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  const mocks = await open(page, [LOWER, HIGHER])

  await page.getByTestId(`select-${LOWER.id}`).check()
  await page.getByTestId(`select-${HIGHER.id}`).check()
  await page.getByTestId('batch-approve-selected').click()

  const notice = page.getByTestId('batch-skipped-notice')
  await expect(notice).toContainText('Mit Warnung übersprungen')
  await expect(notice).toContainText('VW Golf · W 123 AB')
  await expect(page.getByTestId(`proposal-card-${HIGHER.id}`)).toHaveCount(0)
  await expect(page.getByTestId(`proposal-card-${LOWER.id}`)).toBeVisible()
  expect(mocks.batches).toEqual([[HIGHER.id]])
  expect(mocks.approvals).toEqual([])
  await expect(page.getByText('1 genehmigt, 0 fehlgeschlagen')).toBeHidden({ timeout: 15_000 })
  await expectNoPageScroll(page)
  await testInfo.attach('agent-warning-batch-skipped-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN the confirmed approval is refused THEN the card and its warning stay', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, [LOWER], 409)

  await page.getByTestId(`approve-btn-${LOWER.id}`).click()
  await page.getByTestId('confirm-warning-btn').click()

  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
  await expect(page.getByTestId(`proposal-warnings-${LOWER.id}`)).toBeVisible()
  await testInfo.attach('agent-warning-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN nothing is pending THEN no warning box or notice is shown', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const errors = watchErrors(page)
  await open(page, [])

  await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
  await expect(page.locator('[data-testid^="proposal-warnings-"]')).toHaveCount(0)
  await expect(page.getByTestId('batch-skipped-notice')).toHaveCount(0)
  await testInfo.attach('agent-warning-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
