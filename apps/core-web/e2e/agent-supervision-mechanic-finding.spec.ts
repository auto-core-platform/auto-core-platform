import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { ORDER_ID, agentProposal, openSupervision, watchErrors } from './helpers/agent-proposals'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'

/** AUT-2414: the advisor reads the finding text and sees the photos on the supervision card, without raw JSON. */
const FINDING = 'Bremsscheiben vorne verschlissen, Kunde anrufen'
const MEDIA_ID = '11111111-1111-4111-8111-111111111111'
const PHOTO_URL = 'https://storage.test/finding-1.png'
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
const text = DE_AGENT.approvals.finding
/** Element screenshot of the whole card: independent of scroll position and the fixed bottom navigation. */
const attachCard = async (page: Page, testInfo: TestInfo, name: string) => {
  await testInfo.attach(name, { body: await page.getByTestId('proposal-card-finding-prop').screenshot(), contentType: 'image/png' })
}

const finding = () => ({
  ...agentProposal('finding-prop', {
    actionType: 'workshop_order.mechanic_finding',
    payload: {
      workshop_order_id: ORDER_ID,
      workshop_task_id: 'task-1',
      finding: { text: FINDING, media: [{ id: MEDIA_ID, mime_type: 'image/png', caption: null }] },
    },
  }),
  preview_json: { finding_evidence: { text: FINDING, media_count: 1 }, would_change: [] },
})

async function mockFindings(page: Page, readUrl: string, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) =>
    route.fulfill(
      status === 200
        ? {
            status,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                {
                  proposal_id: 'finding-prop',
                  trace_id: 't1',
                  status: 'PENDING',
                  workshop_task_id: 'task-1',
                  finding_text: FINDING,
                  summary: null,
                  created_at: '2026-10-04T12:00:00.000Z',
                  media: [{ id: MEDIA_ID, mime_type: 'image/png', caption: null, read_url: readUrl }],
                },
              ],
            }),
          }
        : { status, contentType: 'application/json', body: JSON.stringify({ message: 'Request failed' }) },
    ),
  )
  await page.route(PHOTO_URL, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }))
}

test('WHEN the advisor opens a finding with a photo THEN text and thumbnail show without expanding, the photo opens large and no raw JSON appears', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await mockFindings(page, PHOTO_URL)
  await openSupervision(page, [finding()])

  const evidence = page.getByTestId('finding-evidence-finding-prop')
  await expect(evidence).toContainText(FINDING)
  const thumb = page.getByTestId(`finding-photo-${MEDIA_ID}`)
  await expect(thumb).toBeVisible()
  await expect(thumb.locator('img')).toHaveJSProperty('complete', true)
  await expect(page.getByTestId('proposal-card-finding-prop')).not.toContainText('media_count')
  expect(await controlsShorterThan44(page.getByTestId('proposal-card-finding-prop'))).toEqual([])
  await expectNoPageScroll(page)
  await attachCard(page, testInfo, 'finding-text-and-photo-de-375')

  await thumb.click()
  await expect(page.getByTestId('finding-photo-dialog')).toBeVisible()
  await testInfo.attach('finding-photo-large-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await page.keyboard.press('Escape')
  await page.getByTestId('toggle-preview-finding-prop').click()
  const panel = page.getByTestId('preview-panel-finding-prop')
  await expect(panel).toBeVisible()
  await expect(panel).not.toContainText(DE_AGENT.approvals.previewDiff)
  await expect(panel).not.toContainText(DE_AGENT.approvals.payloadJson)
  await expect(panel).not.toContainText('media_count')
  expect(errors, 'console or network errors').toEqual([])
})

test('WHEN the photo has no readable URL THEN the card keeps the text and names the missing photo', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const errors = watchErrors(page)
  await mockFindings(page, '')
  await openSupervision(page, [finding()])

  await expect(page.getByTestId('finding-evidence-finding-prop')).toContainText(FINDING)
  await expect(page.getByTestId('finding-photos-missing-finding-prop')).toContainText(text.photosUnavailable_one.replace('{{count}}', '1'))
  await expect(page.getByTestId('finding-photos-finding-prop')).toHaveCount(0)
  await attachCard(page, testInfo, 'finding-photo-unavailable-de-375')
  expect(errors, 'console or network errors').toEqual([])
})

for (const status of [403, 404]) {
  test(`WHEN the findings request answers ${status} THEN the finding text stays visible and the missing photo is named`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockFindings(page, PHOTO_URL, status)
    await openSupervision(page, [finding()])

    await expect(page.getByTestId('finding-evidence-finding-prop')).toContainText(FINDING)
    await expect(page.getByTestId('finding-photos-missing-finding-prop')).toBeVisible()
    await attachCard(page, testInfo, `finding-photos-request-failed-${status}-de-375`)
  })
}
