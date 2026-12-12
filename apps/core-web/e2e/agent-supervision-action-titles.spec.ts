import { test, expect } from '@playwright/test'
import { expectNoPageScroll } from './utils/phone-layout'
import { ORDER_ID, agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'

/** AUT-2222: manual-only proposals get a plain-language title; invoice.finalize names its order. */
const proposal = (id: string, actionType: string, withOrder: boolean) =>
  agentProposal(id, {
    actionType,
    tier: 'HUMAN_ONLY',
    payload: withOrder ? { workshop_order_id: ORDER_ID, reason: 'Auftrag abgeschlossen' } : { reason: 'Zahlung eingegangen' },
    order: withOrder ? { order_number: 'WO-2026-0049' } : null,
  })
const open = openSupervision

for (const [label, width] of [['phone-375', 375], ['desktop-1280', 1280]] as const) {
  test(`WHEN an invoice.finalize proposal has an order THEN the title names it with customer and vehicle at ${label}`, { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await open(page, [proposal('fin-prop', 'invoice.finalize', true)])

    const card = page.getByTestId('proposal-card-fin-prop')
    await expect(page.getByTestId('proposal-title-fin-prop')).toHaveText('Rechnung zu WO-2026-0049 abschließen')
    await expect(card.getByText('Max Mustermann')).toBeVisible()
    await expect(card.getByText('2018 VW Golf VII · G-12345AB')).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach(`invoice-finalize-title-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}

test('WHEN a payment.record proposal has no order THEN it shows a plain title, not Agent-Aktion', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await open(page, [proposal('pay-prop', 'payment.record', false)])

  await expect(page.getByTestId('proposal-title-pay-prop')).toHaveText('Zahlung erfassen')
  await testInfo.attach('payment-record-title-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors, 'console or network errors').toEqual([])
})
