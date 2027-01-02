import type { Page } from '@playwright/test'

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

export const mockRole = (
  id: string,
  name: string,
  systemKey: string | null,
  permissionIds: string[],
  memberCount = 0,
) => ({
  id,
  name,
  systemKey,
  permissionIds,
  version: 1,
  isActive: true,
  memberCount,
  templateKey: null as string | null,
  newTemplatePermissionIds: [] as string[],
})

const SYSTEM_ROLES = [
  mockRole('role-sales', 'Verkauf', 'SALES', ['customer.read'], 1),
  mockRole('role-accounting', 'Buchhaltung', 'ACCOUNTING', ['invoice.read']),
]

/** The role reads of the team settings: the role list, each member's assignments and the rights preview. */
export async function mockTenantRoleReads(page: Page, roles = SYSTEM_ROLES) {
  await page.route(/\/api\/tenant-roles(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill(
          json({
            data: roles,
            meta: { total: roles.length, page: 1, limit: 100, totalPages: 1 },
          }),
        )
      : route.fallback(),
  )
  await page.route(/\/api\/tenant-roles\/templates$/, (route) =>
    route.fulfill(
      json({
        data: [{ key: 'PARTS', permissionIds: ['purchase.order.read', 'stock.adjust', 'stock.cost.read', 'stock.read'] }],
      }),
    ),
  )
  await page.route(/\/api\/tenant-members\/[^/]+\/roles$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill(
          json({
            memberId: 'member',
            authorizationVersion: 1,
            assignments: [],
          }),
        )
      : route.fallback(),
  )
  await page.route(/\/api\/tenant-members\/[^/]+\/roles\/preview$/, (route) =>
    route.fulfill(
      json({
        before: { permissionIds: [], sites: [] },
        after: { permissionIds: [], sites: [] },
      }),
    ),
  )
}
