import type { Page } from '@playwright/test'
import { E2E_SHELL_API_DEFAULTS } from '../../vite-plugins/e2e-shell-api-defaults'
import { elementsPastTheScreen, pageOverflow } from './phone-layout'

/** What the central phone check (phone-layout.spec.ts) reads from one rendered page. */
export interface PhoneLayout {
  /** Every visible control, in page order. A button without text also needs 44px of width. Digits in names are `#`, so counters and dates do not matter. */
  controls: { control: string; width: number; height: number; iconOnly: boolean }[]
  /** Pixels the page is wider than the screen. */
  overflow: number
  /** Elements that reach past the right edge of the screen. */
  pastTheScreen: string[]
}

/** Half a pixel of tolerance: the browser reports 44 px as 43.99999. */
const MIN_SIZE = 43.5

/**
 * Visible controls with their size. Not measured: checkboxes, radios and switches (the touch area is their label, as in
 * PHONE_TOUCH_CONTROLS), and links inside a sentence (exempt in WCAG 2.5.8).
 */
async function visibleControls(page: Page): Promise<PhoneLayout['controls']> {
  return page.evaluate(() => {
    const selector =
      'button:not([role=checkbox]):not([role=switch]):not([role=radio]), a[href], summary, select, textarea, input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), [role=button], [role=tab], [role=combobox]'
    const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().replace(/\d+/g, '#').slice(0, 60)
    const nameOf = (node: HTMLElement) =>
      clean(node.getAttribute('aria-label')) ||
      (node.matches('input, select, textarea') ? '' : clean(node.innerText)) ||
      clean((node as HTMLInputElement).labels?.[0]?.innerText) ||
      clean(node.getAttribute('placeholder')) ||
      clean(node.getAttribute('data-testid') ?? node.id)
    const inSentence = (node: HTMLElement) =>
      node.tagName === 'A' &&
      getComputedStyle(node).display === 'inline' &&
      [...(node.parentElement?.childNodes ?? [])].some((child) => child.nodeType === Node.TEXT_NODE && /\w/.test(child.textContent ?? ''))
    return [...document.body.querySelectorAll<HTMLElement>(selector)]
      .filter((node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !node.closest('[inert], [aria-hidden=true]'))
      .filter((node) => !inSentence(node))
      .map((node) => {
        const { width, height } = node.getBoundingClientRect()
        return { control: `${node.getAttribute('role') ?? node.tagName.toLowerCase()} "${nameOf(node)}"`, width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10, iconOnly: node.tagName === 'BUTTON' && !node.innerText.trim() }
      })
      // sr-only content (skip links) is a 1px box until it has the focus.
      .filter(({ width, height }) => width > 1 && height > 1)
  })
}

export async function readPhoneLayout(page: Page): Promise<PhoneLayout> {
  return { controls: await visibleControls(page), overflow: await pageOverflow(page), pastTheScreen: await elementsPastTheScreen(page) }
}

/** One stable line per problem, without the measured size, so it can be listed in phone-layout-exceptions.json. */
export function layoutProblems(layout: PhoneLayout): string[] {
  return [
    ...layout.controls.filter(({ width, height, iconOnly }) => height < MIN_SIZE || (iconOnly && width < MIN_SIZE)).map(({ control }) => `under 44px: ${control}`),
    ...(layout.overflow > 0 ? ['page scrolls sideways'] : []),
    ...layout.pastTheScreen.map((element) => `past the screen: ${element.replace(/ right=.*$/, '')}`),
  ].sort()
}

/** Entries of `list` that `other` does not have; equal lines count one by one. */
export function without(list: readonly string[], other: readonly string[]): string[] {
  const rest = [...other]
  return list.filter((entry) => {
    const index = rest.indexOf(entry)
    if (index >= 0) rest.splice(index, 1)
    return index < 0
  })
}

/**
 * Answers every /api request that no mock of the route answers, and returns the list of them. No request leaves the
 * browser, so the page never waits for the missing backend. Call it before all other mocks: later ones win.
 */
export async function recordUnmockedApi(page: Page): Promise<string[]> {
  const unmocked: string[] = []
  await page.context().route(/^https?:\/\/[^/]+\/api\//, (route) => {
    const { pathname } = new URL(route.request().url())
    if (route.request().method() === 'GET' && Object.hasOwn(E2E_SHELL_API_DEFAULTS, pathname)) {
      return route.fulfill({ json: E2E_SHELL_API_DEFAULTS[pathname] })
    }
    unmocked.push(`${route.request().method()} ${pathname}`)
    return route.fulfill({ status: 404, json: { message: 'no mock' } })
  })
  return unmocked
}
