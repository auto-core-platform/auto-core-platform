import { matchKnownAppRoutePattern, APP_ROUTE_PATHS, MECHANIC_ROUTE_PATHS } from '../src/lib/app-route-paths'
import exceptions from './phone-layout-exceptions.json' with { type: 'json' }
import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { settleA11yPage } from './utils/a11y'
import { layoutProblems, readPhoneLayout, without, type PhoneLayout } from './utils/phone-layout-check'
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

/** A control that got a new name shows up as a new problem and as a fixed one. */
const NOT_IN_EXCEPTIONS =
  'Do not add or rename an entry in e2e/phone-layout-exceptions.json: the file may only get shorter. Fix the control, also when it was listed under an old name.'

/** Known problem of a page that does not fit at 320px either (WCAG 1.4.10 reflow, docs/a11y-backlog.md). */
const WIDER_THAN_320 = 'page scrolls sideways at 320px'

const known: Record<string, string[]> = exceptions.problems

function describeProblem(problem: string, layout: PhoneLayout) {
  const sizes = layout.controls.filter(({ control }) => problem.endsWith(`: ${control}`)).map(({ width, height }) => `${width}x${height}`)
  return sizes.length > 0 ? `${problem} (${[...new Set(sizes)].join(', ')})` : problem
}

/** Checks the layout once two reads in a row are equal, so a late row, font or re-render is not missed. */
async function expectSettledLayout(page: Page, check: (layout: PhoneLayout) => void) {
  let before = ''
  await expect(async () => {
    const layout = await readPhoneLayout(page)
    const now = JSON.stringify(layout)
    const settled = now === before
    before = now
    expect(settled, 'the layout still changes').toBe(true)
    check(layout)
  }).toPass({ intervals: [100], timeout: 5_000 })
}

/** Compares the page at 375px with its exceptions. */
function checkPhoneLayout(route: PhoneRoute, layout: PhoneLayout) {
  const expected = (known[route.name] ?? []).filter((line) => line !== WIDER_THAN_320)
  expect(layout.controls.length, 'no control was found on the page').toBeGreaterThan(0)
  const problems = layoutProblems(layout)
  const added = without(problems, expected).map((problem) => describeProblem(problem, layout))
  expect(added, `${route.path} at 375px: ${added.join('; ')}. ${HOW_TO_FIX} ${NOT_IN_EXCEPTIONS}`).toEqual([])
  const fixed = without(expected, problems)
  expect(fixed, `fixed on ${route.path}, remove from e2e/phone-layout-exceptions.json: ${fixed.join('; ')}`).toEqual([])
}

/** Reflow at 320px (WCAG 1.4.10): only the sideways scroll counts. */
function checkReflow(route: PhoneRoute, layout: PhoneLayout) {
  const listed = (known[route.name] ?? []).includes(WIDER_THAN_320)
  const message = listed
    ? `fixed on ${route.path}, remove from e2e/phone-layout-exceptions.json: ${WIDER_THAN_320}`
    : `${route.path}: ${WIDER_THAN_320} (${layout.pastTheScreen.join('; ')}). It needs wrapping, or a scroll container for the wide part.`
  expect(layout.overflow > 0, message).toBe(listed)
}

/** Also after a failure, where it shows what was on the page. It must not hide that failure. */
async function attachLayout(page: Page, testInfo: TestInfo, route: PhoneRoute) {
  const layout = await readPhoneLayout(page).catch((error: unknown) => ({ notRead: String(error) }))
  await testInfo.attach('phone-layout', { body: JSON.stringify({ route: route.path, ...layout }, null, 1), contentType: 'application/json' })
}

test.describe('Phone layout of every page', { tag: ['@smoke'] }, () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const route of PHONE_LAYOUT_ROUTES) {
    test(`${route.name} has 44px controls and no sideways scroll at 375px`, async ({ page }, testInfo) => {
      // Dates in names and layouts must not depend on the day of the run.
      await page.clock.setFixedTime('2026-12-07T09:00:00.000Z')
      await route.mock(page)
      try {
        await new AutoCorePage(page, route.name).navigate(route.path)
        await route.ready(page)
        await settleA11yPage(page)
        await page.evaluate(() => document.fonts.ready)
        await expectSettledLayout(page, (layout) => checkPhoneLayout(route, layout))
      } finally {
        await attachLayout(page, testInfo, route)
      }

      await page.setViewportSize({ width: 320, height: 800 })
      await expectSettledLayout(page, (layout) => checkReflow(route, layout))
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
