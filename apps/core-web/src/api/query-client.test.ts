import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { createAppQueryClient, removeDomainQueries } from './query-client'
import { mePermissionKeys } from './me-permissions'
import { RequestTimeoutError } from './request-timeout'

function forbidden() {
  return Object.assign(new Error('Forbidden'), { status: 403 })
}

describe('createAppQueryClient', () => {
  it('WHEN a read times out THEN it is not retried, other failures are retried once', async () => {
    const retry = createAppQueryClient().getDefaultOptions().queries?.retry as (count: number, error: unknown) => boolean
    expect(retry(0, new RequestTimeoutError())).toBe(false)
    expect(retry(0, new Error('boom'))).toBe(true)
    expect(retry(1, new Error('boom'))).toBe(false)
  })

  it('refetches the permissions once when API calls answer 403', async () => {
    const client = createAppQueryClient()
    const permissions = vi.fn().mockResolvedValue({ permissions: [] })
    const observer = new QueryObserver(client, {
      queryKey: mePermissionKeys.member('tenant-a', 'user-1'),
      queryFn: permissions,
    })
    const unsubscribe = observer.subscribe(() => undefined)
    await vi.waitFor(() => expect(permissions).toHaveBeenCalledTimes(1))
    permissions.mockClear()

    await Promise.allSettled([
      client.fetchQuery({ queryKey: ['customers'], queryFn: () => Promise.reject(forbidden()), retry: false }),
      client.fetchQuery({ queryKey: ['vehicles'], queryFn: () => Promise.reject(forbidden()), retry: false }),
    ])

    await vi.waitFor(() => expect(permissions).toHaveBeenCalledTimes(1))
    unsubscribe()
  })

  it('does not refetch the permissions for other failures or for their own 403', async () => {
    const client = createAppQueryClient()
    const spy = vi.spyOn(client, 'refetchQueries')

    await Promise.allSettled([
      client.fetchQuery({ queryKey: ['customers'], queryFn: () => Promise.reject(new Error('boom')), retry: false }),
      client.fetchQuery({
        queryKey: mePermissionKeys.member('tenant-a', 'user-1'),
        queryFn: () => Promise.reject(forbidden()),
        retry: false,
      }),
    ])

    expect(spy).not.toHaveBeenCalled()
  })

  it('refetches the permissions after a mutation answers 403', async () => {
    const client = createAppQueryClient()
    const spy = vi.spyOn(client, 'refetchQueries')

    await client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(forbidden()) })
      .execute(undefined)
      .catch(() => undefined)

    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('removeDomainQueries', () => {
  it('drops domain data and keeps the session and the permission answer', () => {
    const client = new QueryClient()
    client.setQueryData(['auth-session', 'user-1'], { userId: 'user-1' })
    client.setQueryData(mePermissionKeys.member('tenant-a', 'user-1'), { permissions: [] })
    client.setQueryData(['customers', 'list'], [])

    removeDomainQueries(client)

    expect(client.getQueryData(['customers', 'list'])).toBeUndefined()
    expect(client.getQueryData(['auth-session', 'user-1'])).toEqual({ userId: 'user-1' })
    expect(client.getQueryData(mePermissionKeys.member('tenant-a', 'user-1'))).toEqual({ permissions: [] })
  })
})
