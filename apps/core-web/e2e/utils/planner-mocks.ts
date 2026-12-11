import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

type PlannerMock = { timezone: string; openings: unknown[] }
type MockMechanic = { id: string; name: string }

/** Mocks sites, saved views, settings, planner and resources for the planner pages; sidebar stays collapsed. */
export async function mockPlannerApi(
  page: Page,
  options: { planner: PlannerMock; bays: unknown[]; mechanics: MockMechanic[]; viewMode: 'day' | 'week' },
) {
  const { planner, bays, mechanics, viewMode } = options
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(
      json({ timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: planner.openings }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill(json(planner)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill(json({ bays, mechanics: mechanics.map((m, i) => ({ ...m, role: 'MECHANIC', isActive: true, sortOrder: i })) })),
  )
  await page.addInitScript((mode) => {
    if (!window.localStorage.getItem('workshop-planner-view')) window.localStorage.setItem('workshop-planner-view', mode)
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  }, viewMode)
}
