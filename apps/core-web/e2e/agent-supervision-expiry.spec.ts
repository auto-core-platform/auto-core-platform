import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2799: expired proposals name their expiry and can be submitted again; the last 24 hours are marked. */
const HOUR = 60 * 60 * 1000
const hoursFromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString()
const EXPIRED_URL = '/agent/supervision?view=all&status=EXPIRED'
const copy = DE_AGENT.approvals

/** The toast slides in: wait until it is fully there, so the screenshot shows its text. */
async function expectToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]', { hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const payload = (description: string) => ({
  agent_id: 'workshop-agent',
  line_item: { type: 'PART', item_no: 'ZZ-1', description, quantity: 1, unit_price_cents: 990 },
})

const expired = (id: string, opts: Parameters<typeof agentProposal>[1] = {}) => ({
  ...agentProposal(id, { payload: payload('Bremsflüssigkeit'), ...opts }),
  status: 'EXPIRED',
  created_at: hoursFromNow(-9 * 24),
  expires_at: hoursFromNow(-2 * 24),
})

async function openExpired(page: Page, rows: () => ProposalFixture[]) {
  await openSupervision(page, rows)
  await page.goto(EXPIRED_URL)
}

const mockResubmit = (page: Page, respond: () => ReturnType<typeof json>) =>
  page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals/old-prop/resubmit'), (route) => route.fulfill(respond()))

/** Like the API: the list holds only the rows of the asked status, the triage queue only open ones. */
async function openLikeTheApi(page: Page, rows: () => ProposalFixture[]) {
  await openSupervision(page, () => rows().filter((row) => row.status === 'PENDING'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), (route) => {
    const status = new URL(route.request().url()).searchParams.get('status')
    return route.fulfill(json({ data: rows().filter((row) => !status || row.status === status) }))
  })
  await page.goto(EXPIRED_URL)
}

for (const [label, width] of [['375', 375], ['1280', 1280]] as const) {
  test(`WHEN an expired proposal is submitted again THEN a new open proposal refers to the old one at ${label}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    let rows: ProposalFixture[] = [expired('old-prop')]
    let posts = 0
    await mockResubmit(page, () => {
      posts += 1
      const old = rows[0]!
      const created = {
        ...agentProposal('new-prop', { payload: payload('Bremsflüssigkeit') }),
        preview_json: { resubmitted_from: { id: 'old-prop', created_at: old.created_at } },
        created_at: hoursFromNow(0),
        expires_at: hoursFromNow(7 * 24),
      } as unknown as ProposalFixture
      rows = [{ ...old, resubmitted_as: { id: 'new-prop', status: 'PENDING', created_at: created.created_at } } as ProposalFixture, created]
      return json(created, 201)
    })
    await openLikeTheApi(page, () => rows)

    const card = page.getByTestId('proposal-card-old-prop')
    await expect(card.getByTestId('expired-at-old-prop')).toContainText(copy.expiredAt)
    const button = card.getByTestId('resubmit-btn-old-prop')
    await expect(button).toHaveText(copy.resubmit)
    await expectNoPageScroll(page)
    if (width === 375) expect(await controlsShorterThan44(button.locator('..'))).toEqual([])
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach(`proposal-expired-resubmit-offered-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

    await button.click()

    await expectToast(page, copy.resubmitSuccess)
    const handled = card.getByTestId('resubmitted-old-prop')
    await expect(handled).toContainText(copy.resubmitted)
    await expect(button).toHaveCount(0)
    await expect(page.getByTestId('proposal-card-new-prop')).toHaveCount(0)
    if (width === 375) expect(await controlsShorterThan44(handled)).toEqual([])
    await testInfo.attach(`proposal-expired-already-resubmitted-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

    await handled.getByRole('link', { name: copy.openProposals }).click()

    const created = page.getByTestId('proposal-card-new-prop')
    await expect(created.getByTestId('resubmitted-from-new-prop')).toBeVisible()
    await expect(page.getByTestId('proposal-card-old-prop')).toHaveCount(0)
    expect(posts).toBe(1)
    await created.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach(`proposal-resubmitted-with-reference-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN the target changed since THEN resubmitting names the reason and the card stays expired', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockResubmit(page, () =>
    json({ statusCode: 409, message: 'Order changed since the proposal was made; please review', code: 'AGENT_PROPOSAL_TARGET_CHANGED' }, 409),
  )
  await openExpired(page, () => [expired('old-prop')])

  await page.getByTestId('resubmit-btn-old-prop').click()

  await expectToast(page, copy.resubmitTargetGone)
  await expect(page.getByTestId('expired-at-old-prop')).toBeVisible()
  await testInfo.attach('proposal-resubmit-target-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the order is locked THEN resubmitting is disabled with its reason', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await openExpired(page, () => [expired('old-prop', { order: { is_locked: true } })])

  const button = page.getByTestId('resubmit-btn-old-prop')
  await expect(button).toBeDisabled()
  await expect(page.getByTestId('disabled-reason')).toHaveText(copy.resubmitLocked)
  await button.scrollIntoViewIfNeeded()
  await testInfo.attach('proposal-resubmit-locked-order-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN nothing has expired THEN the expired view is empty', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await openExpired(page, () => [])

  await expect(page.getByTestId('approvals-tab')).toBeVisible()
  await expect(page.locator('[data-testid^="resubmit-btn-"]')).toHaveCount(0)
  await expect(page.locator('[data-testid^="proposal-card-"]')).toHaveCount(0)
  const empty = page.getByTestId('approvals-empty-state')
  await expect(empty).toBeVisible()
  await empty.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await testInfo.attach('proposal-expired-view-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN Cmd+K is opened on the expired view THEN it offers to submit the proposal again', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 812 })
  const errors = watchErrors(page)
  // Opening the palette loads the workshop resources and runs the search; there is no backend in this run.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await openExpired(page, () => [expired('old-prop')])
  await expect(page.getByTestId('resubmit-btn-old-prop')).toBeVisible()

  await page.keyboard.press('Control+k')
  await page.keyboard.type('erneut vorlegen')

  await expect(page.getByRole('option', { name: new RegExp(copy.resubmitProposalAction) }).first()).toBeVisible()
  await testInfo.attach('proposal-resubmit-command-palette-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

for (const [label, width] of [['375', 375], ['1280', 1280]] as const) {
  test(`WHEN an open proposal expires in 2 hours THEN it is marked and listed first at ${label}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    const later = { ...agentProposal('later-prop', { payload: payload('Wischerblatt'), order: null, actionType: 'customer.update' }), expires_at: hoursFromNow(72) }
    const soon = { ...agentProposal('soon-prop', { payload: payload('Ölfilter'), order: null, actionType: 'customer.update' }), expires_at: hoursFromNow(2) }
    await openSupervision(page, [later, soon])

    const marker = page.getByTestId('expiring-soon-soon-prop')
    await expect(marker).toHaveText(new RegExp(`${copy.expiresToday}|${copy.expiresTomorrow}`))
    await expect(page.getByTestId('expiring-soon-later-prop')).toHaveCount(0)
    await expect(page.locator('[data-testid^="proposal-card-"]').first()).toHaveAttribute('data-testid', 'proposal-card-soon-prop')
    await expectNoPageScroll(page)
    await testInfo.attach(`proposal-expires-today-first-de-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}
