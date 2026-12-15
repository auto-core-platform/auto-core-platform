import { expect, type Locator } from '@playwright/test'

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
  const buttonBox = await button.boundingBox()
  const reasonBox = await reason.boundingBox()
  expect(buttonBox && reasonBox).toBeTruthy()
  expect(reasonBox!.y).toBeGreaterThanOrEqual(buttonBox!.y + buttonBox!.height - 1)
  expect(reasonBox!.y - (buttonBox!.y + buttonBox!.height)).toBeLessThan(24)
}
