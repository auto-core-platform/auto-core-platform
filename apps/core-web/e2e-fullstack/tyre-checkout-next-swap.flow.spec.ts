import { expect, test } from '@playwright/test'
import { formatLocalDateInZone } from '../src/lib/format/timezone.ts'
import { E2E_FULLSTACK_API_PORT } from '../../core-api/test/e2e-fullstack/constants.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

const apiBase = `http://127.0.0.1:${E2E_FULLSTACK_API_PORT}/api`

function germanDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-')
  return `${day}.${month}.${year}`
}

/** Today as the API validates it: the Vienna day, which is a day ahead of UTC late in the evening. */
function viennaToday(): string {
  return formatLocalDateInZone(new Date(), 'Europe/Vienna')
}

test.describe('Full-stack tyre storage check-out (AUT-2108)', () => {
  test('WHEN a stored set with a swap date of today is checked out THEN the detail shows the API next swap day', async ({ page }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const headers = { Authorization: `Bearer ${fixture.authToken}` }
    const suffix = Date.now().toString(36)

    const parentRes = await page.request.post(`${apiBase}/inventory/locations`, {
      headers,
      data: { name: `Reifenhotel ${suffix}`, code: `TH-${suffix}`.toUpperCase(), type: 'warehouse' },
    })
    expect(parentRes.ok(), `create parent: ${parentRes.status()}`).toBeTruthy()
    const parent = (await parentRes.json()) as { id: string }
    const locationRes = await page.request.post(`${apiBase}/inventory/locations`, {
      headers,
      data: {
        name: `Reifenlager ${suffix}`,
        code: `TS-${suffix}`.toUpperCase(),
        type: 'customer_storage',
        parentId: parent.id,
      },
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
        plannedSwapOn: viennaToday(),
      },
    })
    expect(createRes.ok(), `create tyre set: ${createRes.status()}`).toBeTruthy()
    const created = (await createRes.json()) as { id: string; plannedSwapOn: string | null }

    const checkOutRes = await page.request.post(`${apiBase}/tyre-sets/${created.id}/check-out`, {
      headers,
      data: {},
    })
    expect(checkOutRes.ok(), `check out: ${checkOutRes.status()}`).toBeTruthy()
    const checkedOut = (await checkOutRes.json()) as { status: string; plannedSwapOn: string | null }
    expect(checkedOut.status).toBe('ON_VEHICLE')
    expect(checkedOut.plannedSwapOn).not.toBeNull()
    expect(checkedOut.plannedSwapOn!.slice(0, 10) >= viennaToday()).toBeTruthy()

    await gotoWithReadySession(page, `/workshop/tyre-storage/${created.id}`)
    const planned = page.getByText(/Geplanter Wechsel:/)
    await expect(planned).toHaveText(`Geplanter Wechsel: ${germanDate(checkedOut.plannedSwapOn!)}`)
    await planned.scrollIntoViewIfNeeded()
    await expect(planned).toBeInViewport({ ratio: 1 })
    await testInfo.attach('tyre-checkout-next-swap-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
