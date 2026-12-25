import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './client'
import { fetchCustomerLaborRate } from './labor'

vi.mock('./client')

const group = {
  id: 'g1',
  is_active: true,
  hourly_rate: 130,
  rates: [
    { id: 'r2', hourly_rate: 130, valid_from: '2026-06-01' },
    { id: 'r1', hourly_rate: 110, valid_from: '2026-01-01' },
  ],
}

function respond(groupId: string | null, groups: unknown[] = [group]) {
  vi.mocked(fetchWithAuth).mockImplementation(async (url) =>
    Response.json(String(url).includes('price-groups') ? { data: groups } : { labor_price_group_id: groupId }),
  )
}

describe('fetchCustomerLaborRate (AUT-4461)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('takes the rate valid on the service date', async () => {
    respond('g1')
    await expect(fetchCustomerLaborRate('cus-1', '2026-05-31')).resolves.toBe(110)
    await expect(fetchCustomerLaborRate('cus-1', '2026-06-01')).resolves.toBe(130)
  })

  it('has no rate without an active price group', async () => {
    respond(null)
    await expect(fetchCustomerLaborRate('cus-1', '2026-06-01')).resolves.toBeNull()
    respond('g1', [{ ...group, is_active: false }])
    await expect(fetchCustomerLaborRate('cus-1', '2026-06-01')).resolves.toBeNull()
  })

  it('fails when a request fails, so no rate is shown', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(new Response(null, { status: 403 }))
    await expect(fetchCustomerLaborRate('cus-1', '2026-06-01')).rejects.toThrow()
  })
})
