import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_ACCESS } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import {
  preloadRouteForPathname,
  prefetchMainListRoute,
  prefetchPermittedMainListRoutes,
  resetRouteChunkPrefetchForTests,
  scheduleIdleMainListPrefetch,
} from './route-chunk-prefetch'

const loaderMocks = vi.hoisted(() => ({
  workshopOrders: vi.fn(() => Promise.resolve({ default: () => null })),
  vehicles: vi.fn(() => Promise.resolve({ default: () => null })),
  workshopEstimates: vi.fn(() => Promise.resolve({ default: () => null })),
  workshopPlanner: vi.fn(() => Promise.resolve({ default: () => null })),
  dashboard: vi.fn(() => Promise.resolve({ default: () => null })),
  salesInvoices: vi.fn(() => Promise.resolve({ default: () => null })),
  purchaseOrders: vi.fn(() => Promise.resolve({ default: () => null })),
  tyreStorage: vi.fn(() => Promise.resolve({ default: () => null })),
  customers: vi.fn(() => Promise.resolve({ default: () => null })),
  ensureNamespaceLoaded: vi.fn(() => Promise.resolve()),
}))

vi.mock('./lazy-app-pages', async (original) => ({
  ...(await original<typeof import('./lazy-app-pages')>()),
  loadWorkshopOrderList: loaderMocks.workshopOrders,
  loadVehicleList: loaderMocks.vehicles,
  loadWorkshopEstimateList: loaderMocks.workshopEstimates,
  loadWorkshopPlannerPage: loaderMocks.workshopPlanner,
  loadDashboardPage: loaderMocks.dashboard,
  loadInvoiceListPage: loaderMocks.salesInvoices,
  loadPurchaseOrderList: loaderMocks.purchaseOrders,
  loadTyreStorageListPage: loaderMocks.tyreStorage,
  loadCustomerList: loaderMocks.customers,
}))

vi.mock('@/lib/i18n', async (original) => ({
  ...(await original<typeof import('@/lib/i18n')>()),
  ensureNamespaceLoaded: loaderMocks.ensureNamespaceLoaded,
}))

const adminContext = {
  platformRole: null,
  access: accessForRole('ADMIN'),
  capabilities: null,
}

const viewerContext = {
  platformRole: null,
  access: accessForRole('DEMO'),
  capabilities: null,
}

function setSaveData(enabled: boolean) {
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: { saveData: enabled },
  })
}

describe('route-chunk-prefetch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    resetRouteChunkPrefetchForTests()
    setSaveData(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: undefined,
    })
  })

  it('requests WO list, vehicles, estimates and planner chunks once on idle after login', async () => {
    const cancel = scheduleIdleMainListPrefetch(adminContext)

    expect(loaderMocks.workshopOrders).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    await Promise.resolve()

    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.vehicles).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopEstimates).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopPlanner).toHaveBeenCalledTimes(1)
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledWith('workshop')
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledWith('vehicles')

    // Calling again does not re-request already prefetched chunks.
    prefetchPermittedMainListRoutes(adminContext)
    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.vehicles).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopEstimates).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopPlanner).toHaveBeenCalledTimes(1)

    cancel()
  })

  it('prefetches a single main-list route on hover/focus before idle prefetch runs, including query links', async () => {
    prefetchMainListRoute(`${APP_ROUTE_PATHS.workshopOrders}?status=OPEN`, adminContext)
    await Promise.resolve()

    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.vehicles).not.toHaveBeenCalled()
    expect(loaderMocks.workshopEstimates).not.toHaveBeenCalled()
    expect(loaderMocks.workshopPlanner).not.toHaveBeenCalled()
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledWith('workshop')
  })

  it('does not prefetch routes the user role lacks permission for (403 role)', () => {
    prefetchPermittedMainListRoutes(viewerContext)

    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.vehicles).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopPlanner).toHaveBeenCalledTimes(1)
    expect(loaderMocks.workshopEstimates).not.toHaveBeenCalled()

    // Even direct hover/focus on an estimates saved view is blocked for non-permitted roles.
    prefetchMainListRoute(`${APP_ROUTE_PATHS.workshopEstimates}?status=DRAFT`, viewerContext)
    expect(loaderMocks.workshopEstimates).not.toHaveBeenCalled()
  })

  it.each([
    ['access is not ready', NO_ACCESS],
    ['the member holds no permission', accessForRole(null)],
  ])('does not prefetch anything while %s', (_case, access) => {
    prefetchPermittedMainListRoutes({ platformRole: null, access, capabilities: null })
    prefetchMainListRoute(APP_ROUTE_PATHS.workshopOrders, { platformRole: null, access, capabilities: null })

    expect(loaderMocks.workshopOrders).not.toHaveBeenCalled()
    expect(loaderMocks.dashboard).not.toHaveBeenCalled()
  })

  it('does not prefetch when navigator.connection.saveData is enabled', () => {
    setSaveData(true)

    const cancel = scheduleIdleMainListPrefetch(adminContext)
    vi.advanceTimersByTime(500)
    prefetchMainListRoute(APP_ROUTE_PATHS.workshopOrders, adminContext)

    expect(loaderMocks.workshopOrders).not.toHaveBeenCalled()
    expect(loaderMocks.vehicles).not.toHaveBeenCalled()
    expect(loaderMocks.workshopEstimates).not.toHaveBeenCalled()
    expect(loaderMocks.workshopPlanner).not.toHaveBeenCalled()

    cancel()
  })

  it.each([
    { path: APP_ROUTE_PATHS.dashboard, loaderKey: 'dashboard' as const, namespaces: ['vehicles'] },
    { path: APP_ROUTE_PATHS.salesInvoices, loaderKey: 'salesInvoices' as const, namespaces: ['sales', 'finance'] },
    { path: APP_ROUTE_PATHS.purchaseOrders, loaderKey: 'purchaseOrders' as const, namespaces: ['finance'] },
    { path: APP_ROUTE_PATHS.tyreStorage, loaderKey: 'tyreStorage' as const, namespaces: ['inventory'] },
    { path: APP_ROUTE_PATHS.customers, loaderKey: 'customers' as const, namespaces: ['customers'] },
  ])('preloads initial URL route chunk and locale namespaces in parallel for $path', async ({ path, loaderKey, namespaces }) => {
    preloadRouteForPathname(`${path}?page=1`)
    await Promise.resolve()

    expect(loaderMocks[loaderKey]).toHaveBeenCalledTimes(1)
    for (const ns of namespaces) {
      expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledWith(ns)
    }

    // Deduplicated on repeat call
    preloadRouteForPathname(path)
    expect(loaderMocks[loaderKey]).toHaveBeenCalledTimes(1)
  })

  it('retries a failed namespace load on a subsequent prefetch without re-requesting the chunk', async () => {
    loaderMocks.ensureNamespaceLoaded.mockRejectedValueOnce(new Error('network error'))

    preloadRouteForPathname(APP_ROUTE_PATHS.workshopOrders)
    await vi.advanceTimersByTimeAsync(0)

    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledTimes(1)

    // Subsequent idle/hover prefetch retries the failed namespace without re-importing the chunk.
    prefetchMainListRoute(APP_ROUTE_PATHS.workshopOrders, adminContext)
    await vi.advanceTimersByTimeAsync(0)

    expect(loaderMocks.workshopOrders).toHaveBeenCalledTimes(1)
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenCalledTimes(2)
    expect(loaderMocks.ensureNamespaceLoaded).toHaveBeenLastCalledWith('workshop')
  })
})
