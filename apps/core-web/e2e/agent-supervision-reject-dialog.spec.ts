import { test, expect } from '@playwright/test'
import { ORDER_ID, agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { DE_AGENT } from './helpers/de-agent'

/** AUT-2795: the reason typed for proposal A must not show up when rejecting proposal B. */
const line = (id: string, description: string, cents: number) => ({
  ...agentProposal(id, {
    payload: {
      agent_id: 'workshop-agent',
      workshop_order_id: ORDER_ID,
      line_item: { type: 'PART', item_no: id, description, quantity: 1, unit_price_cents: cents },
    },
  }),
  effective_summary: { target_type: 'WorkshopOrder', target_id: ORDER_ID, amount_eur: cents / 100 },
})

for (const width of [375, 1280]) {
  test(`WHEN I type a reason for A, cancel and reject B THEN the field is empty and the dialog names B (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const errors = watchErrors(page)
    await openSupervision(page, [line('p1', 'Wischerblatt', 990), line('p2', 'Zündkerze', 1250)])

    const dialog = page.getByRole('dialog')
    const reason = dialog.getByLabel(DE_AGENT.rejectDialog.reasonLabel)
    const cancel = dialog.getByRole('button', { name: DE_AGENT.rejectDialog.cancel })

    for (const close of [() => cancel.click(), () => page.keyboard.press('Escape'), () => dialog.locator('.dialog-close').click()]) {
      await page.getByTestId('reject-btn-p1').click()
      await reason.fill('Preis zu niedrig bei Vorschlag A')
      await close()
      await expect(dialog).toHaveCount(0)
      await page.getByTestId('reject-btn-p1').click()
      await expect(reason).toHaveValue('')
      await cancel.click()
    }

    await page.getByTestId('reject-btn-p2').click()
    await expect(reason).toHaveValue('')
    const subject = dialog.getByTestId('reject-proposal-subject')
    await expect(subject).toContainText('Zündkerze')
    await expect(subject).toContainText('WO-2026-0052')
    await expect(subject).toContainText('12,50')
    await expect(dialog).not.toContainText('Nutzlast')
    for (const target of [reason, cancel, dialog.getByTestId('confirm-reject-btn')]) {
      if (width === 375) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach(`reject-dialog-empty-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console or network errors').toEqual([])
  })
}
