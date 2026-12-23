import { expect, type Locator } from '@playwright/test'
import { settledBoxes } from './settled-boxes'

/**
 * The reason line of a disabled primary button: visible, wired with `aria-describedby`, directly below the button,
 * one line, and never only a `title`.
 */
export async function expectReasonUnderButton(button: Locator, reason: Locator, text: string) {
  await expect(button).toBeDisabled()
  await expect(button).not.toHaveAttribute('title', /.+/)
  await expect(reason).toHaveText(text)
  await expect(reason).toBeVisible()
  const id = await reason.getAttribute('id')
  await expect(button).toHaveAttribute('aria-describedby', id ?? '')
  // Both boxes from one frame: a section above that is still loading moves the button and the line.
  const boxes = await settledBoxes(button.page(), { button, reason })
  expect(boxes.reason.height).toBeGreaterThan(0)
  const gap = boxes.reason.y - (boxes.button.y + boxes.button.height)
  expect(gap).toBeGreaterThanOrEqual(-1)
  expect(gap).toBeLessThan(24)
}
