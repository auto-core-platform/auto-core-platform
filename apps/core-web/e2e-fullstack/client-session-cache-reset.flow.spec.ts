import { expect, test, type Page, type Route } from '@playwright/test'
import { E2E_TEST_SIGN_IN_EVENT, resolveE2ETestTokenIdentity } from '../src/auth/e2e-test-token-user.ts'
import { scanA11y } from './a11y-checkpoint.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { dropShownTenantAfterFakedSwitch, gotoWithReadySession } from './harness.ts'
import { createMockCustomer, createMockListResponse } from '../e2e/utils/mock-factories.ts'

/**
 * AUT-819: after a tenant switch, a site switch or a sign-out followed by another user signing in in the same tab, the
 * previous user's, tenant's or site's records must never stay on screen, not even while the new context's data is
 * still loading. The fullstack harness runs with a fixed test token, so switches, the switch endpoints and the
 * follow-up list responses are exercised against the real shell and controlled here. The harness has no Firebase;
 * the sign-in of the second user goes through the test-token seam (`acp:e2e-test-sign-in`).
 */

const TENANT_B = {
  id: 'e2e-fullstack-tenant-b',
  name: 'Auto Core Graz',
  slug: 'graz',
}

const SITE_B = {
  id: 'e2e-fullstack-site-b',
  code: 'SITE-B',
  name: 'Standort B',
}

const TENANT_B_CUSTOMER_LABEL = 'Tenant B Kunde'

const USER_B = {
  uid: 'e2e-fullstack-user-b',
  email: 'e2e-fullstack-user-b@auto.core.test',
  displayName: 'User B',
}

const SAVED_VIEW_A = 'A gespeicherte Ansicht'
const DASHBOARD_WIDGET_A = 'A Dashboard Widget'

/** AUT-2755: business keys of the previous user that a sign-out must remove from this browser. */
const LEFTOVER_LOCAL_STORAGE_KEYS = [
  'acp.inventory.priceOps.intents.v1',
  'acp.inventory.priceOps.seen.v1',
  'purchase-order-recent-vendors',
  'receive-warehouse:last',
  'tyre-storage:last-location-id',
]

const RECENT_VENDOR_ID = 'e2e-vendor-recent'
const PRICE_OPERATION_KEY = '0198a1b2-0000-7000-8000-000000000001'
const PRICE_OPERATION_ITEM_ID = '0198a1b2-0000-7000-8000-000000000002'

/** Seeds what user A leaves behind, in the shapes the app reads: the UI would render these for the next user. */
async function seedLeftoverLocalStorage(page: Page) {
  await page.evaluate(
    ({ vendorId, operationKey }) => {
      const intent = {
        key: operationKey,
        itemId: 'item-a',
        sku: 'SKU-A',
        name: 'Teil von A',
        basisPrice: 10,
        targetPrice: 12,
        targetMinorUnits: 1200,
        expectedRevision: 1,
        createdAt: Date.now(),
      }
      window.localStorage.setItem('acp.inventory.priceOps.intents.v1', JSON.stringify({ [operationKey]: intent }))
      window.localStorage.setItem('acp.inventory.priceOps.seen.v1', JSON.stringify([operationKey]))
      window.localStorage.setItem('purchase-order-recent-vendors', JSON.stringify([vendorId]))
      window.localStorage.setItem('receive-warehouse:last', 'warehouse-a')
      window.localStorage.setItem('tyre-storage:last-location-id', 'location-a')
    },
    { vendorId: RECENT_VENDOR_ID, operationKey: PRICE_OPERATION_KEY },
  )
}

/** Serves the vendor and price-operation data that the previous user's leftovers would point at. */
async function mockLeftoverTargets(page: Page) {
  const now = '2026-10-30T10:00:00.000Z'
  await page.route(/\/api\/vendors(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockListResponse([
              {
                id: RECENT_VENDOR_ID,
                name: 'Lieferant Zuletzt',
                email: null,
                account_number: 'K-100',
                is_active: true,
                supportedBrands: [],
                createdAt: now,
                updatedAt: now,
              },
            ]),
          ),
        })
      : route.continue(),
  )
  await page.route(/\/api\/inventory\/price-operations(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              {
                key: PRICE_OPERATION_KEY,
                itemId: PRICE_OPERATION_ITEM_ID,
                sku: 'SKU-B',
                partName: 'Bremsscheibe',
                brand: null,
                partNumber: 'SKU-B',
                state: 'APPLIED',
                kind: 'RETAIL_PRICE',
                expectedRevision: 1,
                retail_price: '12.00',
                basis_retail_price: '10.00',
                acceptedAt: now,
                finalAt: now,
                errorCode: null,
              },
            ],
            meta: { nextCursor: null, hasNextPage: false, limit: 25 },
          }),
        })
      : route.continue(),
  )
}

/** Client-side navigation: a reload would sign the fixture token's user A in again. */
async function navigateInApp(page: Page, path: string) {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

async function leftoverLocalStorageKeys(page: Page): Promise<string[]> {
  return page.evaluate(
    (keys) => keys.filter((key) => window.localStorage.getItem(key) !== null),
    LEFTOVER_LOCAL_STORAGE_KEYS,
  )
}

/** Name and version mirror CHECK_IN_OFFLINE_DB_NAME / _VERSION in src/features/workshop/check-in/check-in-offline-constants.ts. */
/** Writes one synced check-in draft into the app's offline database. */
async function seedSyncedCheckInDraft(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('auto-core-check-in-offline', 3)
      request.onupgradeneeded = () => {
        const next = request.result
        if (!next.objectStoreNames.contains('drafts')) next.createObjectStore('drafts', { keyPath: 'scopeKey' })
        if (!next.objectStoreNames.contains('photoQueue')) {
          next.createObjectStore('photoQueue', { keyPath: 'clientUploadId' }).createIndex('scopeKey', 'scopeKey')
        }
        if (!next.objectStoreNames.contains('pendingCreates')) {
          next.createObjectStore('pendingCreates', { keyPath: 'orderScopeKey' })
        }
        if (!next.objectStoreNames.contains('mechanicNoteDrafts')) {
          next.createObjectStore('mechanicNoteDrafts', { keyPath: 'scopeKey' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const row = (orderId: string) => ({
      scopeKey: `u/t/s/${orderId}/${orderId}`,
      scope: { userId: 'u', tenantId: 't', siteId: 's', orderId, checkInId: orderId },
      serverBaseRevision: 1,
      draft: {},
      dirty: false,
      pendingServerSync: false,
      pendingCreate: false,
      lastLocalSavedAt: Date.now(),
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('drafts', 'readwrite')
      tx.objectStore('drafts').put(row('synced-order'))
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
}

async function checkInDraftKeys(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('auto-core-check-in-offline', 3)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db.transaction('drafts', 'readonly').objectStore('drafts').getAllKeys()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return keys.map(String).sort()
  })
}

type SessionBody = Record<string, unknown>
type Membership = { tenantId: string }

type SessionState = {
  switched: boolean
  lastSession: SessionBody | null
}

type Deferred = {
  promise: Promise<void>
  resolve: () => void
}

function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

async function fulfillAfterGate(
  route: Route,
  gate: Promise<void>,
  json: unknown,
): Promise<void> {
  await gate
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(json),
  })
}

function customerListBody() {
  return createMockListResponse([
    createMockCustomer({
      id: 'e2e-fullstack-tenant-b-customer',
      first_name: 'Tenant',
      last_name: 'B Kunde',
      email: 'tenant-b@auto.core.test',
    }),
  ])
}

function isCustomerCollectionRequest(route: Route): boolean {
  return new URL(route.request().url()).pathname === '/api/customers'
}

/**
 * Serves `/api/auth/me` and adds a second membership, so the sidebar offers a tenant switch. After `switched`, the
 * session reports the context that `nextActive` returns.
 */
async function routeSession(
  page: Page,
  state: SessionState,
  nextActive: () => SessionBody,
) {
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch()
    const session = (await response.json()) as SessionBody
    state.lastSession = session
    const memberships = [
      ...((session.memberships as Membership[]).filter(
        (membership) => membership.tenantId !== TENANT_B.id,
      )),
      {
        tenantId: TENANT_B.id,
        tenantName: TENANT_B.name,
        tenantSlug: TENANT_B.slug,
        role: 'ADMIN',
        isActive: state.switched,
      },
    ]

    await route.fulfill({
      response,
      json: {
        ...session,
        memberships,
        ...(state.switched ? nextActive() : {}),
      },
    })
  })
}

/** Every site list request gets one more site, so the switcher offers a second one. */
async function routeSites(page: Page) {
  await page.route('**/api/me/sites', async (route) => {
    const response = await route.fetch()
    const sites = (await response.json()) as Array<{ legalEntityId: string }>
    const legalEntityId = sites[0]?.legalEntityId ?? 'e2e-fullstack-legal-entity'
    await route.fulfill({
      response,
      json: [...sites, { ...SITE_B, legalEntityId }],
    })
  })
}

async function routeSwitchEndpoint(
  page: Page,
  path: string,
  state: SessionState,
  gate: Promise<void>,
  responseBody: () => SessionBody,
) {
  await page.route(`**${path}`, async (route) => {
    state.switched = true
    await fulfillAfterGate(route, gate, responseBody())
  })
}

async function routeCustomerListAfterSwitch(
  page: Page,
  state: SessionState,
  gate: Promise<void>,
) {
  await page.route('**/api/customers**', async (route) => {
    if (!isCustomerCollectionRequest(route)) {
      await route.continue()
      return
    }
    if (!state.switched) {
      await route.continue()
      return
    }
    await fulfillAfterGate(route, gate, customerListBody())
  })
}

test.describe('Full-stack client session reset (AUT-819)', () => {
  test('tenant switch never shows records of the tenant being left', async ({ page }) => {
    const fixture = loadE2eFullstackFixture()
    const state: SessionState = { switched: false, lastSession: null }
    const tenantSwitchGate = deferred()
    const customersGate = deferred()

    await routeSession(page, state, () => ({
      activeTenant: TENANT_B,
      activeRole: 'ADMIN',
      // AUT-979: tenant B's only site is active after the switch, as the API now does.
      activeSiteId: SITE_B.id,
    }))
    await routeSwitchEndpoint(
      page,
      '/api/auth/switch-tenant',
      state,
      tenantSwitchGate.promise,
      () => ({ ...state.lastSession, activeTenant: TENANT_B, activeRole: 'ADMIN' }),
    )
    await routeCustomerListAfterSwitch(page, state, customersGate.promise)

    await dropShownTenantAfterFakedSwitch(page, () => state.switched)

    const session = await gotoWithReadySession(page, '/customers')
    await expect(
      page.locator('[data-table-row="true"]').filter({ hasText: fixture.customerLabel }),
    ).toBeVisible()
    await scanA11y(page, 'customers-list')

    await page.getByRole('button', { name: new RegExp(session.activeTenant.name) }).click()
    await page.getByRole('menuitem', { name: `Zu ${TENANT_B.name} wechseln` }).click()

    // While the switch is in flight the old tenant's records are gone.
    await expect(page.getByText('Laden…', { exact: true })).toBeVisible()
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)

    tenantSwitchGate.resolve()

    // The shell may come back before the new tenant's list does: the old records still may not return.
    await expect(page.getByRole('button', { name: new RegExp(TENANT_B.name) })).toBeVisible()
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)

    customersGate.resolve()
    await expect(page.getByText(TENANT_B_CUSTOMER_LABEL)).toBeVisible()
  })

  test('tenant switch swaps the dashboard widgets for those of the new tenant (AUT-1256)', async ({ page }, testInfo) => {
    const state: SessionState = { switched: false, lastSession: null }
    const tenantSwitchGate = deferred()
    const widget = (id: string, name: string) => ({
      id,
      name,
      sourceKey: 'customers',
      sourceLabel: 'customers',
      href: '/customers',
      displayType: 'list',
      createdAt: '2026-10-30T10:00:00.000Z',
    })

    await routeSession(page, state, () => ({
      activeTenant: TENANT_B,
      activeRole: 'ADMIN',
      activeSiteId: SITE_B.id,
    }))
    await routeSwitchEndpoint(
      page,
      '/api/auth/switch-tenant',
      state,
      tenantSwitchGate.promise,
      () => ({ ...state.lastSession, activeTenant: TENANT_B, activeRole: 'ADMIN' }),
    )
    await page.route('**/api/dashboard-widgets', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.switched ? [widget('widget-b', 'B Dashboard Widget')] : [widget('widget-a', DASHBOARD_WIDGET_A)],
        }),
      })
    })

    await dropShownTenantAfterFakedSwitch(page, () => state.switched)

    const session = await gotoWithReadySession(page, '/dashboard')
    await expect(page.getByText(DASHBOARD_WIDGET_A)).toBeVisible()
    await testInfo.attach('aut-1256-dashboard-tenant-a-widget-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: new RegExp(session.activeTenant.name) }).click()
    await page.getByRole('menuitem', { name: `Zu ${TENANT_B.name} wechseln` }).click()

    // While the switch is in flight A's widget is gone; afterwards only B's own widget shows.
    await expect(page.getByText(DASHBOARD_WIDGET_A)).toHaveCount(0)
    tenantSwitchGate.resolve()
    await expect(page.getByText('B Dashboard Widget')).toBeVisible()
    await expect(page.getByText(DASHBOARD_WIDGET_A)).toHaveCount(0)
    await testInfo.attach('aut-1256-dashboard-tenant-b-widget-de', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('site switch never shows records of the site being left', async ({ page }) => {
    const fixture = loadE2eFullstackFixture()
    const state: SessionState = { switched: false, lastSession: null }
    const siteSwitchGate = deferred()
    const customersGate = deferred()

    await routeSession(page, state, () => ({
      activeSiteId: SITE_B.id,
    }))
    await routeSites(page)
    await routeSwitchEndpoint(
      page,
      '/api/me/active-site',
      state,
      siteSwitchGate.promise,
      () => ({ activeSiteId: SITE_B.id }),
    )
    await routeCustomerListAfterSwitch(page, state, customersGate.promise)

    const session = await gotoWithReadySession(page, '/customers')
    await expect(
      page.locator('[data-table-row="true"]').filter({ hasText: fixture.customerLabel }),
    ).toBeVisible()

    await page.getByRole('button', { name: new RegExp(session.activeTenant.name) }).click()
    await page.getByRole('menuitemradio', { name: new RegExp(SITE_B.name) }).click()

    // While the switch is in flight the old site's records must not be visible.
    await expect(page.getByText('Laden…', { exact: true })).toBeVisible()
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)

    siteSwitchGate.resolve()

    // The shell may come back before the new site's list does: the old records still may not return.
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)

    customersGate.resolve()
    await expect(page.getByText(TENANT_B_CUSTOMER_LABEL)).toBeVisible()
  })

  test('the next user signing in on the same tab never sees the previous user\'s data', async ({ page }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const { uid: userAUid, email: userAEmail } = resolveE2ETestTokenIdentity(fixture.authToken)
    if (!userAEmail) throw new Error('The full-stack test token carries no e-mail claim.')
    const state: SessionState = { switched: false, lastSession: null }
    const customersGate = deferred()

    await routeSession(page, state, () => ({
      activeTenant: TENANT_B,
      activeRole: 'ADMIN',
      // AUT-979: tenant B's only site is active after the switch, as the API now does.
      activeSiteId: SITE_B.id,
    }))
    await page.route('**/api/saved-views*', async (route) => {
      if (
        new URL(route.request().url()).pathname !== '/api/saved-views' ||
        route.request().method() !== 'GET'
      ) {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.switched
            ? []
            : [
                {
                  id: 'saved-view-a',
                  listPath: '/customers',
                  name: SAVED_VIEW_A,
                  href: '/customers',
                  visibility: 'PERSONAL',
                  ownerUserId: userAUid,
                  version: 1,
                  createdAt: '2026-10-30T10:00:00.000Z',
                  updatedAt: '2026-10-30T10:00:00.000Z',
                },
              ],
        }),
      })
    })
    // The dashboard layout lives on the server per user and tenant (AUT-1256): A has a widget, B's is empty.
    await page.route('**/api/dashboard-widgets', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: state.switched
            ? []
            : [
                {
                  id: 'widget-a',
                  name: DASHBOARD_WIDGET_A,
                  sourceKey: 'customers',
                  sourceLabel: 'customers',
                  href: '/customers',
                  displayType: 'list',
                  createdAt: '2026-10-30T10:00:00.000Z',
                },
              ],
        }),
      })
    })
    await routeCustomerListAfterSwitch(page, state, customersGate.promise)
    await mockLeftoverTargets(page)

    await dropShownTenantAfterFakedSwitch(page, () => state.switched)

    await gotoWithReadySession(page, '/customers')
    await expect(
      page.locator('[data-table-row="true"]').filter({ hasText: fixture.customerLabel }),
    ).toBeVisible()

    await page.reload()
    await expect(page.getByRole('link', { name: SAVED_VIEW_A })).toBeVisible()
    await expect(
      page.locator('[data-table-row="true"]').filter({ hasText: fixture.customerLabel }),
    ).toBeVisible()

    // AUT-2755: user A leaves price actions and last-used picks behind in this browser.
    await seedLeftoverLocalStorage(page)
    expect(await leftoverLocalStorageKeys(page)).toEqual(LEFTOVER_LOCAL_STORAGE_KEYS)

    // AUT-1269: a real logout ends the session lineage of the fixture token, which every other full-stack spec shares.
    // This spec tests the client reset only, so the server call is answered locally.
    await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 204 }))
    await page.getByRole('button', { name: userAEmail }).click()
    await page.getByRole('menuitem', { name: 'Abmelden' }).click()

    // Signed out: the login screen is shown and nothing of the previous user is left on screen. The harness has no
    // Firebase, so the card shows the unconfigured note instead of the sign-in form.
    await expect(page.getByRole('heading', { name: 'Anmelden', level: 2 })).toBeVisible()
    await expect(page.getByText('Anmeldung ist für diese Umgebung nicht konfiguriert.')).toBeVisible()
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)
    await expect(page.getByRole('link', { name: SAVED_VIEW_A })).toHaveCount(0)
    await scanA11y(page, 'login-screen')
    expect(await leftoverLocalStorageKeys(page)).toEqual([])

    // User B signs in on the same tab; the harness has no Firebase, so this uses the test-token sign-in seam.
    state.switched = true
    await page.evaluate(
      ({ eventName, user }) => {
        window.dispatchEvent(new CustomEvent(eventName, { detail: user }))
      },
      { eventName: E2E_TEST_SIGN_IN_EVENT, user: USER_B },
    )

    // B's customer request is still pending: no record from A may be rendered in the meantime.
    await expect(page.getByRole('button', { name: new RegExp(TENANT_B.name) })).toBeVisible()
    await expect(page.getByText(fixture.customerLabel)).toHaveCount(0)
    await expect(page.getByText(TENANT_B_CUSTOMER_LABEL)).toHaveCount(0)
    await expect(page.getByRole('link', { name: SAVED_VIEW_A })).toHaveCount(0)

    customersGate.resolve()
    await expect(page.getByText(TENANT_B_CUSTOMER_LABEL)).toBeVisible()
    // AUT-2755: B finds none of A's price actions or last-used vendors, warehouse or tyre location.
    expect(await leftoverLocalStorageKeys(page)).toEqual([])
    // Price actions: B's own operation is listed; A's "seen" mark would have hidden it.
    await navigateInApp(page, '/inventory')
    const priceActions = page.getByRole('region', { name: 'Letzte Preisänderungen' })
    await expect(priceActions).toBeVisible()
    await expect(priceActions.getByText('Bremsscheibe')).toBeVisible()
    await testInfo.attach('next-user-inventory-price-actions-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // Recent vendors: A's last-used vendor is listed under all vendors only, never in a "recent" group.
    await navigateInApp(page, '/purchase-orders/new')
    await expect(page.getByText('Lieferant Zuletzt')).toBeVisible()
    await expect(page.getByText('Zuletzt genutzt', { exact: true })).toHaveCount(0)
    await testInfo.attach('next-user-purchase-order-vendors-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // The dashboard layout is B's own (role defaults), never A's.
    await page.getByRole('link', { name: 'Dashboard' }).first().click()
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
    await expect(page.getByText(DASHBOARD_WIDGET_A)).toHaveCount(0)
  })

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1280, height: 800 },
  ]) {
    test(`AUT-2755: sign-out removes local business keys and the synced check-in draft at ${viewport.width}px`, async ({ page }, testInfo) => {
      const fixture = loadE2eFullstackFixture()
      const { email: userAEmail } = resolveE2ETestTokenIdentity(fixture.authToken)
      if (!userAEmail) throw new Error('The full-stack test token carries no e-mail claim.')
      await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 204 }))

      // The ready check reads the tenant name, which the collapsed 375px sidebar hides: load wide, then resize.
      await gotoWithReadySession(page, '/customers')
      await page.setViewportSize(viewport)
      await seedLeftoverLocalStorage(page)
      // Only synced data: an unsynced draft makes the interactive sign-out ask first (unit-tested for forced sign-outs).
      await seedSyncedCheckInDraft(page)
      expect(await checkInDraftKeys(page)).toEqual(['u/t/s/synced-order/synced-order'])

      // Below the sidebar breakpoint the user menu sits in the sidebar sheet.
      if (viewport.width < 768) await page.locator('[data-sidebar="trigger"]').click()
      await page.getByRole('button', { name: userAEmail }).click()
      await page.getByRole('menuitem', { name: 'Abmelden' }).click()

      await expect(page.getByRole('heading', { name: 'Anmelden', level: 2 })).toBeVisible()
      await expect.poll(() => leftoverLocalStorageKeys(page)).toEqual([])
      await expect.poll(() => checkInDraftKeys(page)).toEqual([])
      await testInfo.attach(`sign-out-local-data-cleared-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('the user menu shows the admin token user, then the TECH token user', async ({ page }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const admin = resolveE2ETestTokenIdentity(fixture.authToken)
    const tech = resolveE2ETestTokenIdentity(fixture.mechanicAuthToken)
    if (!admin.email || !tech.email) throw new Error('The full-stack test tokens carry no e-mail claim.')
    expect(tech.email).not.toBe(admin.email)

    await gotoWithReadySession(page, '/customers')
    const adminMenu = page.getByRole('button', { name: admin.email })
    await expect(adminMenu).toBeVisible()
    await expect(page.getByRole('button', { name: 'e2e-fullstack@auto.core.test' })).toHaveCount(0)
    await testInfo.attach('user-menu-admin-token-user-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // The harness has no Firebase; the sign-in seam switches the shell to the TECH token's identity.
    await page.evaluate(
      ({ eventName, user }) => {
        window.dispatchEvent(new CustomEvent(eventName, { detail: user }))
      },
      { eventName: E2E_TEST_SIGN_IN_EVENT, user: tech },
    )
    await expect(page.getByRole('button', { name: tech.email })).toBeVisible()
    await expect(adminMenu).toHaveCount(0)
    await testInfo.attach('user-menu-tech-token-user-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
