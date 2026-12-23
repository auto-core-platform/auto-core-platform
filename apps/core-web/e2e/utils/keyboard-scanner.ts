import type { Page } from '@playwright/test'

const KEY_GAP_SECONDS = 0.002

/**
 * Sends `code` and Enter like a keyboard scanner: every key carries its own time, 2 ms after the one before.
 * `page.keyboard.type` waits until the page has handled a key before it sends the next one, so on a busy page the keys
 * arrive as far apart as slow manual typing and the app rightly does not take them for a scan.
 */
export async function scanWithKeyboard(page: Page, code: string) {
  const session = await page.context().newCDPSession(page)
  const start = Date.now() / 1000
  const keys = [
    ...[...code].map((char) => ({ key: char, text: char })),
    { key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 },
  ]
  await Promise.all(
    keys.flatMap((key, index) => {
      const timestamp = start + index * KEY_GAP_SECONDS
      return [
        session.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, timestamp }),
        session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key, text: undefined, timestamp }),
      ]
    }),
  )
  await session.detach()
}
