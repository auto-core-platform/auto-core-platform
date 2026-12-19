import 'fake-indexeddb/auto'
import { QueryClient } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getClientSessionGeneration,
  isClientSessionResetting,
  resetClientSession,
  runWithClientSessionPending,
  useClientSessionGeneration,
  useClientSessionResetting,
} from '@/auth/client-session-reset'
import {
  listAllCheckInOfflineDrafts,
  saveCheckInOfflineDraft,
  type CheckInOfflineDraftRecord,
} from '@/features/workshop/check-in/check-in-offline-store'
import { PENDING_REQUISITIONS_STORAGE_KEY } from '@/pages/purchase-orders/pending-requisitions'
import { mePermissionKeys } from '@/api/me-permissions'
import { savedViewsStorageKey } from '@/features/saved-views/SavedViewsProvider'
import { readListScrollAnchor, rememberListScrollAnchor } from '@/lib/list-scroll-anchors'
import {
  resetIntentPrefetchScheduler,
  scheduleDetailPrefetch,
  scheduleIntentPrefetch,
} from '@/lib/intent-prefetch'

const SESSION_LOCAL_STORAGE_KEYS = [
  'acp:onboarding-checklist:dismissed:user-1',
  'acp:global-search:recent:user-1:tenant-a',
  'acp.push.registration',
  'acp.push.keep-alive',
  'emailForSignIn',
  'acp:mechanic-id',
  'acp.inventory.priceOps.intents.v1',
  'acp.inventory.priceOps.seen.v1',
  'purchase-order-recent-vendors',
  'receive-warehouse:last',
  'tyre-storage:last-location-id',
]

/** Kept across a full reset by the AUT-819 product decision: per user, never shown to another user. */
const KEPT_USER_LOCAL_STORAGE_KEYS = [
  'acp:dashboard-widgets:user-1',
  savedViewsStorageKey('user-1', 'tenant-a'),
  savedViewsStorageKey('user-1', 'tenant-b'),
]

const DEVICE_LOCAL_STORAGE_KEYS = [
  'acp:ui-language',
  'acp:sidebar-collapsed',
  'acp:sidebar-groups',
  'acp:ios-install-hint-dismissed',
  'workshop-board-view-mode',
  'workshop-planner-view',
  'deviceId',
  'e2e-active-role',
  'e2e-active-site-id',
]

const TENANT_SESSION_STORAGE_KEY = 'acp.document-brand-extraction.legal-entity-1'
const DEVICE_SESSION_STORAGE_KEY = 'acp:chunk-reload-at'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

describe('resetClientSession pending shortage requisitions (AUT-1575)', () => {
  it.each(['session', 'context'] as const)('drops another tenant\'s pending requisitions on a %s reset', async (scope) => {
    window.sessionStorage.setItem(PENDING_REQUISITIONS_STORAGE_KEY, '[{"brandId":7}]')
    await resetClientSession(new QueryClient(), scope)
    expect(window.sessionStorage.getItem(PENDING_REQUISITIONS_STORAGE_KEY)).toBeNull()
  })
})

describe('resetClientSession', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    resetIntentPrefetchScheduler()
    vi.useRealTimers()
  })

  it('cancels every running query strictly before it clears the cache', async () => {
    const queryClient = new QueryClient()
    const cancellation = deferred<void>()
    const order: string[] = []

    vi.spyOn(queryClient, 'cancelQueries').mockImplementation(() => {
      order.push('cancel')
      return cancellation.promise
    })
    vi.spyOn(queryClient, 'clear').mockImplementation(() => {
      order.push('clear')
    })

    const resetting = resetClientSession(queryClient)
    await Promise.resolve()

    expect(order).toEqual(['cancel'])
    expect(isClientSessionResetting()).toBe(true)

    cancellation.resolve()
    await resetting

    expect(order).toEqual(['cancel', 'clear'])
    expect(isClientSessionResetting()).toBe(false)
  })

  it('leaves neither query nor mutation cache entries behind', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(['auth-session', 'user-1'], { userId: 'user-1', tenant: 'tenant-a' })
    queryClient.setQueryData(['customers', 'list'], [{ id: 'customer-1' }])
    const mutationCache = queryClient.getMutationCache()
    mutationCache.build(queryClient, { mutationFn: async () => undefined, mutationKey: ['customer', 'update'] })

    await resetClientSession(queryClient)

    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0)
  })

  it('removes the cached permissions and domain queries of the old tenant on a tenant switch', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(mePermissionKeys.member('tenant-a', 'user-1'), { permissions: ['customer.read'] })
    queryClient.setQueryData(['customers', 'tenant-a', 'list'], [{ id: 'customer-1' }])

    await resetClientSession(queryClient, 'context')

    expect(queryClient.getQueryData(mePermissionKeys.member('tenant-a', 'user-1'))).toBeUndefined()
    expect(queryClient.getQueryData(['customers', 'tenant-a', 'list'])).toBeUndefined()
  })

  it('removes session storage and the previous user keys but keeps per-user views and device preferences', async () => {
    for (const key of [...SESSION_LOCAL_STORAGE_KEYS, ...KEPT_USER_LOCAL_STORAGE_KEYS]) {
      window.localStorage.setItem(key, 'value')
    }
    for (const key of DEVICE_LOCAL_STORAGE_KEYS) window.localStorage.setItem(key, 'value')
    window.sessionStorage.setItem(TENANT_SESSION_STORAGE_KEY, 'extraction-1')
    window.sessionStorage.setItem(DEVICE_SESSION_STORAGE_KEY, '1700000000000')

    await resetClientSession(new QueryClient(), 'session')

    for (const key of SESSION_LOCAL_STORAGE_KEYS) {
      expect(window.localStorage.getItem(key), key).toBeNull()
    }
    for (const key of [...KEPT_USER_LOCAL_STORAGE_KEYS, ...DEVICE_LOCAL_STORAGE_KEYS]) {
      expect(window.localStorage.getItem(key), key).toBe('value')
    }
    expect(window.sessionStorage.getItem(TENANT_SESSION_STORAGE_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(DEVICE_SESSION_STORAGE_KEY)).toBe('1700000000000')
  })

  it('keeps the signed-in user keys on a tenant or site switch', async () => {
    for (const key of [...SESSION_LOCAL_STORAGE_KEYS, ...KEPT_USER_LOCAL_STORAGE_KEYS]) {
      window.localStorage.setItem(key, 'value')
    }
    window.sessionStorage.setItem(TENANT_SESSION_STORAGE_KEY, 'extraction-1')
    const queryClient = new QueryClient()
    queryClient.setQueryData(['customers', 'list'], [{ id: 'customer-1' }])

    await resetClientSession(queryClient, 'context')

    for (const key of [...SESSION_LOCAL_STORAGE_KEYS, ...KEPT_USER_LOCAL_STORAGE_KEYS]) {
      expect(window.localStorage.getItem(key), key).toBe('value')
    }
    expect(window.sessionStorage.getItem(TENANT_SESSION_STORAGE_KEY)).toBeNull()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('drops a response that resolves after the reset instead of repopulating the cache', async () => {
    const queryClient = new QueryClient()
    const response = deferred<{ id: string }>()
    const queryKey = ['customers', 'list']

    // A query function that ignores the abort signal still resolves after the switch.
    const request = queryClient.fetchQuery({
      queryKey,
      queryFn: () => response.promise,
      retry: false,
    })

    await resetClientSession(queryClient, 'context')
    response.resolve({ id: 'customer-of-the-site-being-left' })
    await request.catch(() => undefined)
    await Promise.resolve()

    expect(queryClient.getQueryData(queryKey)).toBeUndefined()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  // ADR-0035 §7: a saved list position belongs to the context it was taken in; after a tenant or site switch it must not
  // be restored into another tenant's rows that happen to share a record ID.
  it.each(['session', 'context'] as const)('forgets saved list scroll positions on a %s reset', async (scope) => {
    rememberListScrollAnchor('list-key', { rowId: 'r10', offset: 12 })

    await resetClientSession(new QueryClient(), scope)

    expect(readListScrollAnchor('list-key')).toBeUndefined()
  })

  it('bumps the session generation so user-scoped providers reload', async () => {
    const before = getClientSessionGeneration()
    const { result } = renderHook(() => useClientSessionGeneration())

    await act(async () => {
      await resetClientSession(new QueryClient())
    })

    expect(getClientSessionGeneration()).toBe(before + 1)
    expect(result.current).toBe(before + 1)
  })

  it('reports itself pending through the shared hook while the work runs', async () => {
    const work = deferred<void>()
    const { result } = renderHook(() => useClientSessionResetting())

    let running!: Promise<void>
    act(() => {
      running = runWithClientSessionPending(() => work.promise)
    })

    expect(result.current).toBe(true)
    expect(isClientSessionResetting()).toBe(true)

    await act(async () => {
      work.resolve()
      await running
    })

    expect(result.current).toBe(false)
    expect(isClientSessionResetting()).toBe(false)
  })

  it('cancels pending speculative prefetches on session or context reset', async () => {
    vi.useFakeTimers()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const prefetchSpy = vi.spyOn(queryClient, 'prefetchQuery')

    scheduleIntentPrefetch('row-hover:pending-on-reset', () => {
      scheduleDetailPrefetch(queryClient, {
        queryKey: ['vehicles', 'detail', 'pending-on-reset'],
        queryFn: async () => ({ id: 'pending-on-reset' }),
      })
    })

    await resetClientSession(queryClient, 'context')
    vi.advanceTimersByTime(100)
    expect(prefetchSpy).toHaveBeenCalledTimes(0)
  })
})

describe('resetClientSession check-in drafts on sign-out (AUT-2755)', () => {
  const snapshot = {
    odometer: 1,
    fuel_level: 50,
    items_left: '',
    key_count: 0,
    warning_lights: [],
    condition: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
    damage_markers: [],
  } as CheckInOfflineDraftRecord['draft']

  function draft(orderId: string, unsynced: boolean) {
    return {
      scope: { userId: 'u', tenantId: 't', siteId: 's', orderId, checkInId: orderId },
      serverBaseRevision: 1,
      draft: snapshot,
      dirty: unsynced,
      pendingServerSync: unsynced,
      pendingCreate: false,
    }
  }

  it('drops synced drafts and keeps unsynced ones on a session reset', async () => {
    await saveCheckInOfflineDraft(draft('synced', false))
    await saveCheckInOfflineDraft(draft('unsynced', true))

    await resetClientSession(new QueryClient(), 'session')

    const left = await listAllCheckInOfflineDrafts()
    expect(left.map((row) => row.scope.orderId)).toEqual(['unsynced'])
  })
})
