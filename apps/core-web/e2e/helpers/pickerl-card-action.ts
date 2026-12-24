import type { Page } from '@playwright/test'

/** Runs a Pickerl row action: a row button from 768 px up, an entry of the card's "..." menu on phones (AUT-3660). */
export async function clickPickerlRowAction(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1280) >= 768) {
    await page.getByRole('button', { name }).first().click()
    return
  }
  await page.getByRole('button', { name: /Aktionen für/ }).first().click()
  await page.getByRole('menuitem', { name }).click()
}
