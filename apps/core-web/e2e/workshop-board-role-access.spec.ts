import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockBay, createMockEmployee } from './utils/mock-factories'
import { DE_WORKSHOP, workshopOrderAssignAria } from './helpers/de-workshop'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

const ORDER_ID = 'ws-board-role-1'
const ORDER_NUMBER = 'WO-2026-2001'

const resources = {
  mechanics: [createMockEmployee({ id: 'emp-mech-role', name: 'Mechanic 1', role: 'MECHANIC', isActive: true, sortOrder: 1 })],
  bays: [createMockBay({ id: 'bay-role', name: 'Bay 01', isActive: true, sortOrder: 1 })],
}
const board = {
  data: [
    {
      id: ORDER_ID,
      orderNumber: ORDER_NUMBER,
      status: 'INTAKE',
      customer: { id: 'cust-1', type: 'PRIVATE', firstName: 'Pilot', lastName: 'Customer', companyName: null },
      vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'SK-20-1' },
      mechanicId: null,
      bayId: null,
      stagingLocationId: null,
      partsStatus: 'READY',
      tasks: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
}

async function openBoardAs(page: Page, role: 'ACCOUNTING' | 'DEMO' | 'ADMIN') {
  await page.addInitScript((r) => {
    window.localStorage.setItem('e2e-active-role', r)
    window.localStorage.removeItem('workshop-board-view-mode')
  }, role)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ json: resources }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => route.fulfill({ json: board }))
  await ensureDefaultScopeContextHandshake(page)
  await page.goto('/workshop/board')
}

test.describe('Workshop board role access (AUT-1855)', () => {
  test('WHEN ACCOUNTING opens the board THEN the menu entry is gone and the route shows no access', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openBoardAs(page, 'ACCOUNTING')
    await expect(page.getByRole('status').filter({ hasText: deCommon.access.none })).toBeVisible()
    await expect(page.locator('nav a[href="/workshop/board"]')).toHaveCount(0)
    await expect(page.getByText(ORDER_NUMBER)).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('workshop-board-accounting-no-access-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN DEMO (board.read only) opens the board THEN orders show without Zuweisen and drag grip', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openBoardAs(page, 'DEMO')
    await expect(page.getByText(ORDER_NUMBER)).toBeVisible()
    await expect(page.getByRole('button', { name: workshopOrderAssignAria(ORDER_NUMBER) })).toHaveCount(0)
    await expect(page.locator('[data-dnd-grip-handle]')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('workshop-board-demo-read-only-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN ADMIN opens the board THEN Zuweisen and drag grip are offered', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openBoardAs(page, 'ADMIN')
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.board.title })).toBeVisible()
    await expect(page.getByRole('button', { name: workshopOrderAssignAria(ORDER_NUMBER) })).toBeVisible()
    await expect(page.locator('[data-dnd-grip-handle]')).toHaveCount(1)
    expect(errors).toEqual([])
    await testInfo.attach('workshop-board-admin-assign-de', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
