import { expect, type Locator } from '@playwright/test'
import { heightOf } from './height-of'

/**
 * AUT-4778: the main button in the bar has one height on every record page: 40px, and 44px on a phone. A label that needs
 * two lines beside the amounts of a phone makes it higher (`twoLinesOnPhone`).
 */
export async function expectBarButtonHeight(button: Locator, { twoLinesOnPhone = false } = {}) {
  const onPhone = (button.page().viewportSize()?.width ?? 0) < 768
  const phone = twoLinesOnPhone ? 56 : 44
  await expect.poll(heightOf(button), { message: 'height of the main button in the bar' }).toBe(onPhone ? phone : 40)
}
