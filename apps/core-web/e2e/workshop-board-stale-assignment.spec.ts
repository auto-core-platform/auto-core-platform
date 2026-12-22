import { test, expect, type Browser, type Page } from '@playwright/test'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/** AUT-3747: an assignment or undo never overwrites what a colleague changed in the meantime. */
const ANNA = { id: 'emp-anna', name: 'Anna Berger' }
const LUKAS = { id: 'emp-lukas', name: 'Lukas Hofer' }
const EXPECTED_409 = { status: 409, urlSuffix: '/api/workshop/board/assign' }
const now = new Date().toISOString()

type AssignBody = { orderId: string; mechanicId: string | null; expectedMechanicId?: string | null }

/** One board shared by both browsers; it rejects a stale expected mechanic like the API does. */
function createServer() {
  const order = {
    id: 'o1',
    orderNumber: 'WO-2026-0072',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-1' },
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    mechanicId: null as string | null,
    bayId: null,
    createdAt: now,
    updatedAt: now,
  }
  return { order, patches: [] as AssignBody[] }
}

async function openBoard(browser: Browser, server: ReturnType<typeof createServer>, language: 'de' | 'en', width = 1280) {
  const context = await browser.newContext({ viewport: { width, height: 800 } })
  const page = await context.newPage()
  const errors = trackErrors(page, EXPECTED_409)
  await page.addInitScript((lang) => {
    window.localStorage.setItem('acp:ui-language', lang)
    window.localStorage.setItem('workshop-board-view-mode', 'mechanic')
  }, language)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({
      json: {
        mechanics: [ANNA, LUKAS].map((mechanic, index) =>
          createMockEmployee({ ...mechanic, role: 'MECHANIC', isActive: true, sortOrder: index + 1 }),
        ),
        bays: [],
      },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill({ json: { data: [server.order] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/assign'), (route) => {
    const body = route.request().postDataJSON() as AssignBody
    server.patches.push(body)
    const current = [ANNA, LUKAS].find((mechanic) => mechanic.id === server.order.mechanicId)
    if (body.expectedMechanicId !== undefined && body.expectedMechanicId !== server.order.mechanicId) {
      return route.fulfill({
        status: 409,
        json: {
          statusCode: 409,
          code: current ? 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED' : 'WORKSHOP_BOARD_ASSIGNMENT_REMOVED',
          orderNumber: server.order.orderNumber,
          assignee: current?.name,
        },
      })
    }
    server.order.mechanicId = body.mechanicId
    return route.fulfill({ json: { id: server.order.id, mechanicId: body.mechanicId, updatedAt: now } })
  })
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate('/workshop/board')
  await expect(page.getByTestId('workshop-order-card-o1')).toBeVisible()
  return { page, errors, close: () => context.close() }
}

async function assignFromMenu(page: Page, menuName: string | RegExp, mechanicId: string) {
  await page.getByTestId('workshop-order-card-o1').getByRole('button', { name: menuName }).click()
  await page.getByTestId(`assign-mechanic-${mechanicId}`).click()
}

/** The toast slides and fades in: the screenshot needs its resting state. */
async function settledToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(toast).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
}

const cardInColumn = (page: Page, columnId: string) =>
  page.getByTestId(`board-column-${columnId}`).getByTestId('workshop-order-card-o1')

const DE_MENU = workshopOrderAssignAria('WO-2026-0072')

test.describe('AUT-3747: stale board assignment', () => {
  test('WHEN a colleague reassigned the order and "Rückgängig" is clicked THEN their assignment stays and a toast names them', async ({ browser }, testInfo) => {
    const server = createServer()
    const first = await openBoard(browser, server, 'de')
    await assignFromMenu(first.page, DE_MENU, ANNA.id)
    const moved = first.page.locator('[data-sonner-toast]').filter({ hasText: `WO-2026-0072 → ${ANNA.name}` })
    await expect(moved).toBeVisible()

    const second = await openBoard(browser, server, 'de')
    await assignFromMenu(second.page, DE_MENU, LUKAS.id)
    await expect(cardInColumn(second.page, LUKAS.id)).toBeVisible()

    await moved.getByRole('button', { name: 'Rückgängig' }).click()

    await settledToast(first.page, `WO-2026-0072 wurde inzwischen ${LUKAS.name} zugewiesen.`)
    await expect(cardInColumn(first.page, LUKAS.id)).toBeVisible()
    expect(server.order.mechanicId).toBe(LUKAS.id)
    expect(server.patches.at(-1)).toEqual({ orderId: 'o1', mechanicId: null, expectedMechanicId: ANNA.id })
    expect([...first.errors, ...second.errors]).toEqual([])
    await testInfo.attach('aut-3747-undo-blocked-de-1280', { body: await first.page.screenshot(), contentType: 'image/png' })
    await first.close()
    await second.close()
  })

  test('WHEN two people move the same card THEN the second gets the reason and sees the first assignment', async ({ browser }, testInfo) => {
    const server = createServer()
    const first = await openBoard(browser, server, 'en')
    const second = await openBoard(browser, server, 'en')
    const menu = 'Assign WO-2026-0072'

    await assignFromMenu(first.page, menu, ANNA.id)
    await expect(cardInColumn(first.page, ANNA.id)).toBeVisible()
    await assignFromMenu(second.page, menu, LUKAS.id)

    await settledToast(second.page, `WO-2026-0072 has since been assigned to ${ANNA.name}.`)
    await expect(cardInColumn(second.page, ANNA.id)).toBeVisible()
    expect(server.order.mechanicId).toBe(ANNA.id)
    expect([...first.errors, ...second.errors]).toEqual([])
    await testInfo.attach('aut-3747-second-move-rejected-en-1280', { body: await second.page.screenshot(), contentType: 'image/png' })
    await first.close()
    await second.close()
  })

  test('WHEN the assignment was removed meanwhile THEN a phone user is told and nothing is changed', async ({ browser }, testInfo) => {
    const server = createServer()
    server.order.mechanicId = ANNA.id
    const phone = await openBoard(browser, server, 'de', 375)
    server.order.mechanicId = null

    await assignFromMenu(phone.page, DE_MENU, LUKAS.id)

    await settledToast(phone.page, 'Die Zuweisung von WO-2026-0072 wurde inzwischen entfernt.')
    await expect(cardInColumn(phone.page, 'unassigned')).toBeVisible()
    expect(server.order.mechanicId).toBeNull()
    expect(phone.errors).toEqual([])
    await testInfo.attach('aut-3747-assignment-removed-de-375', { body: await phone.page.screenshot(), contentType: 'image/png' })
    await phone.close()
  })
})
