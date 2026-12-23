import { expect, type Locator } from '@playwright/test'

/**
 * The element is at least `pixels` high. Asks again while the page still renders: a single `boundingBox()` is null when the
 * element was just replaced. Rounded, because the browser reports 44 px as 43.99999.
 */
export async function expectMinHeight(target: Locator, pixels: number) {
  await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(pixels)
}
