import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'

/** AUT-1406: typing a name that already exists in the tenant shows a hint; creating anyway needs a confirming click. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const page1 = (data: unknown[]) => ({ data, meta: { total: data.length, page: 1, limit: 100, totalPages: 1 } })

async function setup(page: Page, initial: ReturnType<typeof createMockEmployee>[]) {
  const problems: string[] = []
  const posts: Record<string, unknown>[] = []
  const patches: { url: string; body: Record<string, unknown> }[] = []
  let employees = [...initial]
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) => route.fulfill(json(page1([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      posts.push(body)
      const created = createMockEmployee({ id: `new-${posts.length}`, name: String(body.name) })
      employees = [...employees, created]
      await route.fulfill({ ...json(created), status: 201 })
      return
    }
    const includeInactive = new URL(route.request().url()).searchParams.get('includeInactive') === 'true'
    await route.fulfill(json(page1(employees.filter((employee) => includeInactive || employee.isActive))))
  })
  await page.route(/\/api\/employees\/[^/?]+$/, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const body = route.request().postDataJSON() as Record<string, unknown>
    patches.push({ url: route.request().url(), body })
    employees = employees.map((employee) => (route.request().url().endsWith(employee.id) ? { ...employee, ...body } : employee))
    return route.fulfill(json(employees.find((employee) => route.request().url().endsWith(employee.id))))
  })
  await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule/, (route) => route.fulfill(json({ current: null, history: [] })))
  await page.route(/\/api\/employees\/[^/]+\/inspection-evidence/, (route) => route.fulfill(json(page1([]))))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  return { problems, posts, patches }
}

async function openCreateAndType(page: Page, name: string) {
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  return dialog
}

for (const width of [1280, 375]) {
  test(`AUT-1406: WHEN the name of an active employee is typed (case/space differs) THEN a hint with Öffnen shows and creating needs Trotzdem anlegen (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const { problems, posts } = await setup(page, [createMockEmployee({ id: 'e-1', name: 'Markus Huber' })])
    const dialog = await openCreateAndType(page, '  markus HUBER ')

    await expect(dialog.getByTestId('employee-duplicate-hint')).toContainText('aktiven Mitarbeiter „Markus Huber“')
    await expect(dialog.getByRole('button', { name: 'Reaktivieren' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Anlegen', exact: true })).toHaveCount(0)
    await testInfo.attach(`hr-employee-duplicate-active-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Trotzdem anlegen' }).click()
    await expect.poll(() => posts.length).toBe(1)
    expect(posts[0]).toMatchObject({ name: 'markus HUBER' })
    expect(problems).toEqual([])
  })

  test(`AUT-1406: WHEN the name of an inactive employee is typed THEN Reaktivieren reactivates instead of creating (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const { problems, posts, patches } = await setup(page, [createMockEmployee({ id: 'e-2', name: 'Markus Huber', isActive: false })])
    const dialog = await openCreateAndType(page, 'Markus Huber')

    await expect(dialog.getByTestId('employee-duplicate-hint')).toContainText('inaktiven Mitarbeiter „Markus Huber“')
    await expect(dialog.getByRole('button', { name: 'Öffnen' })).toBeVisible()
    await testInfo.attach(`hr-employee-duplicate-inactive-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Reaktivieren' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0].body).toMatchObject({ isActive: true })
    expect(posts).toHaveLength(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await testInfo.attach(`hr-employee-duplicate-reactivated-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}

test('AUT-1406: WHEN the typed name is new THEN no hint shows and Anlegen creates directly', async ({ page }, testInfo) => {
  const { problems, posts } = await setup(page, [createMockEmployee({ id: 'e-1', name: 'Markus Huber' })])
  const dialog = await openCreateAndType(page, 'Markus Hube')

  await expect(dialog.getByTestId('employee-duplicate-hint')).toHaveCount(0)
  await testInfo.attach('hr-employee-duplicate-none-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByRole('button', { name: 'Anlegen', exact: true }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(problems).toEqual([])
})

test('AUT-1406: WHEN Öffnen is clicked on the hint THEN the dialog closes and the existing employee detail opens', async ({ page }, testInfo) => {
  const { problems, posts } = await setup(page, [createMockEmployee({ id: 'e-1', name: 'Markus Huber' })])
  const dialog = await openCreateAndType(page, 'Markus Huber')
  await dialog.getByRole('button', { name: 'Öffnen' }).click()

  const sheet = page.getByRole('dialog')
  await expect(sheet).toHaveCount(1)
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Markus Huber')
  await expect(sheet.getByTestId('employee-duplicate-hint')).toHaveCount(0)
  await testInfo.attach('hr-employee-duplicate-open-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(posts).toHaveLength(0)
  expect(problems).toEqual([])
})
