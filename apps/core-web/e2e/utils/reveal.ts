import { expect, type Locator } from '@playwright/test'
import { settledBoxes } from './settled-boxes'

/**
 * Scrolls `target` to the middle of the screen and waits until it rests there. A page that is still loading can replace the
 * element while it is scrolled ("not attached to the DOM") or push it out of view again; then it is looked up and scrolled again.
 */
export async function revealSettled(target: Locator) {
  await expect(async () => {
    await target.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'center' }), undefined, { timeout: 1_000 })
    await settledBoxes(target.page(), { target })
    await expect(target).toBeInViewport({ timeout: 100 })
  }).toPass()
}
