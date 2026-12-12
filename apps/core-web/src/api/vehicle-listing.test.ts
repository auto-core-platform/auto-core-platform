import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  fetchWithAuth: mocks.fetchWithAuth,
}))

import { fetchVehicleListing } from './vehicle-listing'

function res(status: number, body: string) {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } })
}

describe('fetchVehicleListing', () => {
  afterEach(() => mocks.fetchWithAuth.mockReset())

  it('returns null for an empty 200 (no listing yet)', async () => {
    mocks.fetchWithAuth.mockResolvedValue(res(200, ''))
    await expect(fetchVehicleListing('v1')).resolves.toBeNull()
  })

  it('returns null for a JSON null body', async () => {
    mocks.fetchWithAuth.mockResolvedValue(res(200, 'null'))
    await expect(fetchVehicleListing('v1')).resolves.toBeNull()
  })

  it('returns the listing for a 200 with body', async () => {
    mocks.fetchWithAuth.mockResolvedValue(res(200, '{"id":"l1"}'))
    await expect(fetchVehicleListing('v1')).resolves.toEqual({ id: 'l1' })
  })

  it('throws for 404 (unknown vehicle)', async () => {
    mocks.fetchWithAuth.mockResolvedValue(res(404, '{"message":"Not found"}'))
    await expect(fetchVehicleListing('v1')).rejects.toMatchObject({ status: 404 })
  })
})
