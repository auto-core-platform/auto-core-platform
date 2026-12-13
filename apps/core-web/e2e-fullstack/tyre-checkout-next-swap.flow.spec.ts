import { expect, test } from '@playwright/test'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

const apiBase = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`
const PAST_PLANNED_SWAP = '2020-01-01'

function germanDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-')
  return `${day}.${month}.${year}`
}

test.describe('Full-stack tyre storage check-out (AUT-2108)', () => {
  test('WHEN a stored set with a past swap date is checked out THEN the detail shows the next swap day, not the past one', async ({ page }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = { Authorization: `Bearer ${fixture.authToken}` }
    const suffix = Date.now().toString(36)

    const locationRes = await page.request.post(`${apiBase}/inventory/locations`, {
      headers,
      data: { name: `Reifenlager ${suffix}`, code: `TS-${suffix}`.toUpperCase(), type: 'warehouse' },
    })
    expect(locationRes.ok(), `create location: ${locationRes.status()}`).toBeTruthy()
    const location = (await locationRes.json()) as { id: string }

    const createRes = await page.request.post(`${apiBase}/tyre-sets`, {
      headers,
      data: {
        customerId: fixture.customerId,
        label: `Sommerräder ${suffix}`,
        season: 'SUMMER',
        locationId: location.id,
        plannedSwapOn: PAST_PLANNED_SWAP,
      },
    })
    expect(createRes.ok(), `create tyre set: ${createRes.status()}`).toBeTruthy()
    const created = (await createRes.json()) as { id: string; plannedSwapOn: string | null }
    expect(created.plannedSwapOn).toBe(PAST_PLANNED_SWAP)

    const checkOutRes = await page.request.post(`${apiBase}/tyre-sets/${created.id}/check-out`, {
      headers,
      data: {},
    })
    expect(checkOutRes.ok(), `check out: ${checkOutRes.status()}`).toBeTruthy()
    const checkedOut = (await checkOutRes.json()) as { status: string; plannedSwapOn: string | null }
    expect(checkedOut.status).toBe('ON_VEHICLE')
    expect(checkedOut.plannedSwapOn).not.toBeNull()
    const todayIso = new Date().toISOString().slice(0, 10)
    expect(checkedOut.plannedSwapOn!.slice(0, 10) >= todayIso).toBeTruthy()

    await gotoWithReadySession(page, `/workshop/tyre-storage/${created.id}`)
    const planned = page.getByText(/Geplanter Wechsel:/)
    await expect(planned).toHaveText(`Geplanter Wechsel: ${germanDate(checkedOut.plannedSwapOn!)}`)
    await expect(page.getByText(germanDate(PAST_PLANNED_SWAP))).toHaveCount(0)
    await testInfo.attach('tyre-checkout-next-swap-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
