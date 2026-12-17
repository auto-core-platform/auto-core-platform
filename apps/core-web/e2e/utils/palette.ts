import { expect, type Page } from '@playwright/test'

const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'

/** Opens Strg+K and returns once the palette input is visible. */
export async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder(PLACEHOLDER)
  await expect(input).toBeVisible()
  return input
}

/**
 * AUT-2724: opens Strg+K, asserts that every named action is offered (or, with `absent`, not offered), runs `whileOpen` and closes the palette again.
 */
export async function expectPaletteActions(
  page: Page,
  names: Array<string | RegExp>,
  /** Runs while the palette is open (the test attaches its screenshot here). */
  whileOpen?: () => Promise<void>,
  options: { absent?: boolean } = {},
) {
  await openPalette(page)
  for (const name of names) {
    // A name with a child list (one entry per line / proposal) is matched as a pattern: the entry may sit under its parent.
    const option = page.getByRole('option', typeof name === 'string' ? { name, exact: true } : { name })
    if (options.absent) await expect(option).toHaveCount(0)
    else await expect(option.first()).toBeVisible()
  }
  await whileOpen?.()
  await page.keyboard.press('Escape')
  await expect(page.getByPlaceholder(PLACEHOLDER)).toHaveCount(0)
}
