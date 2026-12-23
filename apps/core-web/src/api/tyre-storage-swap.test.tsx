import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tyreMeasurementKeys } from './tyre-measurement-keys'
import { tyreOutboundKeys } from './tyre-outbound'
import { tyrePrepareKeys } from './tyre-prepare'
import { tyreStorageKeys, useSwapTyreSets } from './tyre-storage'
import { workshopKeys } from './workshop'

vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  fetchWithAuth: vi.fn(async () => new Response('{}')),
}))

type Body = Parameters<ReturnType<typeof useSwapTyreSets>['mutateAsync']>[0]['body']

const plain: Body = { workshopOrderId: 'wo', outgoingId: 'out', incomingId: 'in', locationId: 'rack' }

async function invalidatedBy(extra: Partial<Body>) {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useSwapTyreSets(), { wrapper })
  await result.current.mutateAsync({ body: { ...plain, ...extra }, idempotencyKey: 'key' })
  return invalidate.mock.calls.map(([filters]) => filters?.queryKey)
}

/** Every swap checks a set out: the tyre sets, the order's assignment and the prepare list reload. */
const always = [tyreStorageKeys.all, tyreOutboundKeys.all, tyrePrepareKeys.all]

describe('useSwapTyreSets', () => {
  afterEach(cleanup)

  it('reloads only the tyre sets when the swap just moves them', async () => {
    expect(await invalidatedBy({})).toEqual(always)
  })

  it('reloads the measurements and the order when wheels are measured', async () => {
    const wheels = [{ position: 'FL' }] as Body['wheels']
    expect(await invalidatedBy({ wheels })).toEqual([...always, tyreMeasurementKeys.all, workshopKeys.all])
  })

  it('reloads the order when the storage fee is billed', async () => {
    expect(await invalidatedBy({ billStorageFee: true })).toEqual([...always, workshopKeys.all])
  })
})
