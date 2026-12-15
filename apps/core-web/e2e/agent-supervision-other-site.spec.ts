import { test, expect } from '@playwright/test'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { ORDER_ID, agentProposal, openSupervision, watchErrors, type ProposalFixture } from './helpers/agent-proposals'

/** AUT-2221: a proposal for an order of another site names the site and cannot be approved from here. */
const proposal = (id: string, site: { site_name: string; in_active_site: boolean }): ProposalFixture =>
  agentProposal(id, {
    payload: {
      agent_id: 'workshop-agent',
      workshop_order_id: ORDER_ID,
      line_item: { type: 'PART', item_no: 'X', description: 'Bremsflüssigkeit DOT 4', quantity: 1, unit_price_cents: 1000 },
    },
    order: { order_number: 'WO-2026-0052', ...site },
  })

const open = openSupervision

for (const [label, width] of [['phone-375', 375], ['desktop-1280', 1280]] as const) {
  test(`WHEN the order is in Graz and Wien is active THEN the card names the site and approve is disabled at ${label}`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, [proposal('graz-prop', { site_name: 'Graz', in_active_site: false })])

    const card = page.getByTestId('proposal-card-graz-prop')
    await expect(card.getByText('Graz', { exact: true })).toBeVisible()
    await expect(card.getByTestId('approve-btn-graz-prop')).toBeDisabled()
    await expect(card.getByTestId('other-site-hint-graz-prop')).toContainText('Graz')
    await expect(card.getByTestId('reject-btn-graz-prop')).toBeEnabled()
    await expect(card.getByTestId('select-graz-prop')).toHaveCount(0)
    await expectNoPageScroll(page)
    if (width < 640) expect(await controlsShorterThan44(card), 'controls under 44px').toEqual([])
    await testInfo.attach(`proposal-other-site-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN the order is in the active site THEN no site label shows and approve is enabled', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [proposal('wien-prop', { site_name: 'Wien', in_active_site: true })])

  const card = page.getByTestId('proposal-card-wien-prop')
  await expect(card.getByTestId('approve-btn-wien-prop')).toBeEnabled()
  await expect(card.getByTestId('other-site-hint-wien-prop')).toHaveCount(0)
  await expect(card.getByText('Wien', { exact: true })).toHaveCount(0)
  await testInfo.attach('proposal-active-site-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

/** AUT-2324: one click on the card switches to the order's site, stays on the page and unlocks approve. */
test('WHEN the order is in an authorized other site THEN one click switches the site and approve becomes enabled', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  let activeSite = 'site-wien'
  const fixture = () => proposal('graz-prop', { site_name: 'Graz', in_active_site: activeSite === 'site-graz' })
  await page.route(/\/api\/me\/active-site/, (route) => {
    activeSite = 'site-graz'
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ activeSiteId: 'site-graz' }) })
  })
  await open(page, [fixture()], [{ id: 'site-graz', code: 'GRZ', name: 'Graz', legalEntityId: 'le-1' }])
  const withSite = () => ({ ...fixture(), workshop_order_summary: { ...fixture().workshop_order_summary, site_id: 'site-graz' } })
  await page.route(/\/api\/agent-proposals/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [withSite()] }) }),
  )
  await page.reload()

  const card = page.getByTestId('proposal-card-graz-prop')
  await expect(card.getByTestId('approve-btn-graz-prop')).toBeDisabled()
  const switchButton = card.getByTestId('switch-site-btn-graz-prop')
  await expect(switchButton).toBeVisible()
  expect(await controlsShorterThan44(card), 'controls under 44px').toEqual([])
  await testInfo.attach('proposal-switch-site-button-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await switchButton.click()
  await expect(card.getByTestId('approve-btn-graz-prop')).toBeEnabled()
  await expect(card.getByTestId('switch-site-btn-graz-prop')).toHaveCount(0)
  await expect(card.getByTestId('other-site-hint-graz-prop')).toHaveCount(0)
  await expect(page).toHaveURL(/\/agent\/supervision/)
  await testInfo.attach('proposal-switched-site-approve-enabled-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN the order site is not in my sites THEN no switch button shows', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [proposal('graz-prop', { site_name: 'Graz', in_active_site: false })])
  const card = page.getByTestId('proposal-card-graz-prop')
  await expect(card.getByTestId('other-site-hint-graz-prop')).toBeVisible()
  await expect(card.getByTestId('switch-site-btn-graz-prop')).toHaveCount(0)
  await testInfo.attach('proposal-no-switch-unauthorized-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
