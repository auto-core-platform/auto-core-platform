import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }

test.describe('UI primitives: 44px touch targets below sm (AUT-1058)', () => {
  test('default and icon Button reach 44px at 375px and keep desktop sizes at 1280px', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/workshop/capacity')

    const prevWeek = page.getByRole('button', { name: deWorkshop.capacity.page.previousWeek })
    const thisWeek = page.getByRole('button', { name: deWorkshop.capacity.page.thisWeek })
    await expect(prevWeek).toBeVisible()
    await expect(thisWeek).toBeVisible()

    const prevPhone = (await prevWeek.boundingBox())!
    const thisPhone = (await thisWeek.boundingBox())!
    expect(prevPhone.width, 'icon button width at 375px').toBeGreaterThanOrEqual(44)
    expect(prevPhone.height, 'icon button height at 375px').toBeGreaterThanOrEqual(44)
    expect(thisPhone.height, 'default button height at 375px').toBeGreaterThanOrEqual(44)
    await testInfo.attach('primitives-button-icon-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize(DESKTOP)
    await expect(prevWeek).toBeVisible()
    const prevDesktop = (await prevWeek.boundingBox())!
    const thisDesktop = (await thisWeek.boundingBox())!
    expect(Math.round(prevDesktop.width), 'icon button width at 1280px').toBe(36)
    expect(Math.round(prevDesktop.height), 'icon button height at 1280px').toBe(36)
    expect(Math.round(thisDesktop.height), 'default button height at 1280px').toBe(36)
    await testInfo.attach('primitives-button-icon-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
