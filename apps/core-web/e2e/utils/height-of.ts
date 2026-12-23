import type { Locator } from '@playwright/test'

/**
 * Reads the height of `target` for a poll: `await expect.poll(heightOf(button)).toBeGreaterThanOrEqual(44)`. A single
 * `boundingBox()` is null when the page has just replaced the element. Rounded, because the browser reports 44 px as 43.99999.
 */
export const heightOf = (target: Locator) => async () => Math.round((await target.boundingBox())?.height ?? 0)
