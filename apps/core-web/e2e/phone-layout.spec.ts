import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { matchKnownAppRoutePattern, APP_ROUTE_PATHS, MECHANIC_ROUTE_PATHS } from '../src/lib/app-route-paths'
import exceptions from './phone-layout-exceptions.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { settleA11yPage } from './utils/a11y'
import { layoutProblems, readPhoneLayout, recordUnmockedApi, without, type PhoneLayout } from './utils/phone-layout-check'
import { pageOverflow } from './utils/phone-layout'
import { PHONE_LAYOUT_ROUTES, type PhoneRoute } from './utils/phone-layout-routes'

/**
 * The central phone check: every page at 375px has controls of at least 44px and never scrolls sideways. Do not repeat
 * this in other specs. Dialogs, menus and expanded rows are not opened here.
 *
 * Known problems are listed per page in phone-layout-exceptions.json, which may only get shorter
 * (e2e-fullstack/a11y-baseline.ratchet.test.mjs compares it with the base branch).
 */
const HOW_TO_FIX =
  'Give the control `max-sm:min-h-11` (a link also needs `inline-flex items-center`), or put PHONE_TOUCH_CONTROLS from src/lib/touch-targets.ts on the page root. ' +
  'A page that scrolls sideways needs wrapping, or a scroll container for the wide part.'

/** Known problem of a page that does not fit at 320px either (WCAG 1.4.10 reflow, docs/a11y-backlog.md). */
const WIDER_THAN_320 = 'page scrolls sideways at 320px'

const known: Record<string, string[]> = exceptions.problems

function describeProblem(problem: string, layout: PhoneLayout) {
  const sizes = layout.controls.filter(({ control }) => problem.endsWith(`: ${control}`)).map(({ width, height }) => `${width}x${height}`)
  return sizes.length > 0 ? `${problem} (${[...new Set(sizes)].join(', ')})` : problem
}

/** Compares the page with its exceptions once two reads in a row are equal, so a late row or font does not matter. */
async function expectPhoneLayout(page: Page, route: PhoneRoute) {
  const expected = (known[route.name] ?? []).filter((line) => line !== WIDER_THAN_320)
  let before = ''
  await expect(async () => {
    const layout = await readPhoneLayout(page)
    const now = JSON.stringify(layout)
    const settled = now === before
    before = now
    expect(settled, 'the layout still changes').toBe(true)
    expect(layout.controls.length, 'no control was found on the page').toBeGreaterThan(0)
    const problems = layoutProblems(layout)
    const added = without(problems, expected).map((problem) => describeProblem(problem, layout))
    expect(added, `${route.path} at 375px: ${added.join('; ')}. ${HOW_TO_FIX}`).toEqual([])
    const fixed = without(expected, problems)
    expect(fixed, `fixed on ${route.path}, remove from e2e/phone-layout-exceptions.json: ${fixed.join('; ')}`).toEqual([])
  }).toPass({ intervals: [100], timeout: 5_000 })
}

const attachJson = (testInfo: TestInfo, name: string, body: unknown) =>
  testInfo.attach(name, { body: JSON.stringify(body, null, 1), contentType: 'application/json' })

test.describe('Phone layout of every page', { tag: ['@smoke'] }, () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const route of PHONE_LAYOUT_ROUTES) {
    test(`${route.name} has 44px controls and no sideways scroll at 375px`, async ({ page }, testInfo) => {
      // Dates in names and layouts must not depend on the day of the run.
      await page.clock.setFixedTime('2026-12-07T09:00:00.000Z')
      const unmocked = await recordUnmockedApi(page)
      await route.mock(page)
      await new AutoCorePage(page, route.name).navigate(route.path)
      await route.ready(page)
      await settleA11yPage(page)
      await page.evaluate(() => document.fonts.ready)

      try {
        await expectPhoneLayout(page, route)
      } finally {
        await attachJson(testInfo, 'phone-layout', { route: route.path, ...(await readPhoneLayout(page)) })
      }
      expect([...new Set(unmocked)], `requests without a mock, add them to utils/phone-layout-routes.ts: ${[...new Set(unmocked)].join(', ')}`).toEqual([])

      await page.setViewportSize({ width: 320, height: 800 })
      await expect
        .poll(async () => (await pageOverflow(page)) > 0, `${route.path} at 320px: ${WIDER_THAN_320}, or it no longer does and the line has to leave e2e/phone-layout-exceptions.json`)
        .toBe((known[route.name] ?? []).includes(WIDER_THAN_320))
    })
  }
})

test('every app route is visited by the phone check or listed as not visited', { tag: ['@smoke'] }, () => {
  const visited = new Set(PHONE_LAYOUT_ROUTES.map(({ path }) => matchKnownAppRoutePattern(path)))
  const notVisited = [...Object.values(APP_ROUTE_PATHS), ...Object.values(MECHANIC_ROUTE_PATHS)].filter((path) => !visited.has(path))
  expect(notVisited.sort(), 'add a new page to utils/phone-layout-routes.ts; remove a visited one from phone-layout-exceptions.json').toEqual(
    [...exceptions.routesNotVisited].sort(),
  )
})
