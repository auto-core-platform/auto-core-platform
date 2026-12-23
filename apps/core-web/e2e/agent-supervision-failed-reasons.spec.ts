import { test, expect } from '@playwright/test'
import { DE_AGENT } from './helpers/de-agent'
import EN_AGENT from '../../../locales/en/agent.json' with { type: 'json' }
import { agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2793: every failed card names a reason and who decided, also after a reload. */
const REF = 'f0000000'
const RAW = 'Invalid `prisma.customer.update()` invocation'
const CASES = [
  ['customer-changed', 'AGENT_PROPOSAL_CUSTOMER_CHANGED'],
  ['data-changed', 'AGENT_PROPOSAL_DATA_CHANGED'],
  ['email-taken', 'AGENT_PROPOSAL_EMAIL_TAKEN'],
  ['vehicle-exists', 'AGENT_PROPOSAL_VEHICLE_EXISTS'],
  ['action-unavailable', 'AGENT_PROPOSAL_ACTION_UNAVAILABLE'],
  ['payload-invalid', 'AGENT_PROPOSAL_PAYLOAD_INVALID'],
  ['unknown', null],
] as const

const failed = (id: string, code: string | null) => ({
  ...agentProposal(id, { actionType: 'customer.update', order: null }),
  status: 'FAILED',
  reason: RAW,
  reason_code: code,
  decided_by: 'user-1',
  decided_by_name: 'Werner Meister',
  decided_at: '2026-10-05T09:00:00.000Z',
})

for (const [slug, code] of CASES) {
  for (const locale of ['de', 'en'] as const) {
    test(`WHEN a proposal failed with ${slug} THEN the card names the reason and the decider after a reload (${locale})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      if (locale === 'en') await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
      const errors = watchErrors(page)
      const id = `${REF}-${slug}`
      const copy = (locale === 'de' ? DE_AGENT : EN_AGENT).approvals.reasons
      const text = code ? copy[code] : copy.unknown.replace('{{ref}}', REF)
      await openSupervision(page, [failed(id, code)])
      await page.reload()
      await page.getByTestId('filter-all-btn').click()

      const note = page.getByTestId(`proposal-reason-${id}`)
      await expect(note).toHaveText(text)
      const card = page.getByTestId(`proposal-card-${id}`)
      await expect(card.getByTestId(`decided-by-${id}`)).toContainText('Werner Meister')
      await expect(card).not.toContainText('prisma')
      await note.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await expectNoPageScroll(page)
      await testInfo.attach(`proposal-failed-${slug}-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors, 'console or network errors').toEqual([])
    })
  }
}
