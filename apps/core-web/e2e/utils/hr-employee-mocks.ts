import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

/** Mocks the endpoints the employee detail sheet loads besides the employee itself. */
export async function mockEmployeeSideEndpoints(page: Page, employeeId: string, schedule: unknown = { current: null, history: [] }) {
  await page.route(new RegExp(`/api/hr/employees/${employeeId}/work-schedule`), (route) =>
    route.fulfill(json(schedule)),
  )
  await page.route(new RegExp(`/api/employees/${employeeId}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
export function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}


type MockEmployeesApiOptions = {
  /** The one employee of the list; its id is the route target of GET/PATCH. */
  employee: { id: string } & Record<string, unknown>
  members?: unknown[]
  /** Further employees that only appear in the list. */
  otherEmployees?: unknown[]
  /** A status >= 400 makes `/api/tenant-members` fail. */
  membersStatus?: number
  /** A status >= 400 makes PATCH fail with `patchBody`. */
  patchStatus?: number
  patchBody?: unknown
  schedule?: unknown
}

/** Mocks the employee list, its PATCH and every endpoint the detail sheet loads. Returns the PATCH bodies received. */
export async function mockEmployeesApi(page: Page, options: MockEmployeesApiOptions) {
  let employee = { ...options.employee }
  const patches: Array<Record<string, unknown>> = []
  const members = options.members ?? []
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee, ...(options.otherEmployees ?? [])], meta: { total: 1 + (options.otherEmployees?.length ?? 0), page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${employee.id}$`), async (route) => {
    if (options.patchStatus && options.patchStatus >= 400) {
      return route.fulfill(json(options.patchBody ?? {}, options.patchStatus))
    }
    const patch = route.request().postDataJSON() as Record<string, unknown>
    patches.push(patch)
    employee = { ...employee, ...patch }
    return route.fulfill(json(employee))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    options.membersStatus && options.membersStatus >= 400
      ? route.fulfill(json({ message: 'Forbidden' }, options.membersStatus))
      : route.fulfill(json({ data: members, meta: { total: members.length, page: 1, limit: 100, totalPages: 1 } })),
  )
  await mockEmployeeSideEndpoints(page, employee.id, options.schedule)
  return patches
}
