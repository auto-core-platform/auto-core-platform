import { expect, type Page } from '@playwright/test'

/**
 * Whether the list shows `name` as a table row (desktop) or as a card (phone). Waits until it shows one of them:
 * `if (await row.count())` right after opening the page takes the phone branch while a desktop list is still loading.
 */
export async function isTableRow(page: Page, name: string | RegExp): Promise<boolean> {
  const row = page.getByRole('row').filter({ hasText: name })
  const card = page.getByRole('listitem').filter({ hasText: name })
  await expect(row.or(card).first()).toBeVisible()
  return (await row.count()) > 0
}
