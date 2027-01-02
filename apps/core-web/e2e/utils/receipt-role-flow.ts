import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockScopeContextHandshake } from './scope-context-handshake'
import { mockRole, mockTenantRoleReads } from './tenant-role-mocks'

/** Mocked team settings for the AUT-871 flow: one member without roles, and a tenant that gets a receipt-only role. */
const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

export const RECEIPT = ['purchase.order.read', 'purchase.order.receive', 'stock.read']

const member = {
  id: 'm-rosa',
  tenantId: 'tenant-1',
  userId: 'user-rosa',
  email: 'rosa@werkstatt.example',
  firstName: 'Rosa',
  lastName: 'Lager',
  role: 'TECH',
  isActive: true,
  canCollectPayment: false,
  canApproveDunning: false,
  invitationStatus: 'ACCEPTED',
  assignedRoles: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

export async function openReceiptRoleFlow(page: Page) {
  const roles = [mockRole('role-sales', 'Verkauf', 'SALES', ['customer.read'])]
  const writes: { path: string; body: unknown }[] = []
  let assigned: { roleId: string; siteId: string | null }[] = []
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(
      json({
        data: [member],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/tenant-members\/[^/]+\/sites$/, (route) => route.fulfill(json({ siteIds: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await mockTenantRoleReads(page, roles)
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-roles'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON() as {
      name: string
      permissionIds: string[]
    }
    writes.push({ path: 'create', body })
    const created = mockRole('role-receipt', body.name, null, body.permissionIds)
    roles.push(created)
    return route.fulfill(json(created, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-roles/role-receipt/members'), (route) =>
    route.fulfill(
      json({
        data: [
          {
            memberId: member.id,
            email: member.email,
            firstName: 'Rosa',
            lastName: 'Lager',
            isActive: true,
          },
        ],
      }),
    ),
  )
  await page.route(/\/api\/tenant-members\/[^/]+\/roles$/, (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        assignments: typeof assigned
      }
      writes.push({ path: 'assign', body })
      assigned = body.assignments
      roles[roles.length - 1].memberCount = 1
    }
    return route.fulfill(
      json({
        memberId: member.id,
        authorizationVersion: assigned.length + 1,
        assignments: assigned.map((entry) => ({
          ...entry,
          name: 'Wareneingang',
          systemKey: null,
          roleVersion: 1,
        })),
      }),
    )
  })
  await page.route(/\/api\/tenant-members\/[^/]+\/roles\/preview$/, (route) => {
    const { assignments } = route.request().postDataJSON() as {
      assignments: unknown[]
    }
    return route.fulfill(
      json({
        before: { permissionIds: [], sites: [] },
        after: { permissionIds: assignments.length ? RECEIPT : [], sites: [] },
      }),
    )
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/settings/team')
  return writes
}
