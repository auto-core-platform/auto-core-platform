import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchWithAuth }))

import { fetchResolvedLaborOperation } from './labor'

describe('fetchResolvedLaborOperation', () => {
  beforeEach(() => {
    fetchWithAuth.mockReset()
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({ hourlyRate: 95 }) })
  })

  it('sends the service date so a rate planned for next month applies to that appointment', async () => {
    await fetchResolvedLaborOperation('op-1', 'veh-1', 'cus-1', '2027-01-15')
    expect(fetchWithAuth.mock.calls[0][0]).toContain('date=2027-01-15')
  })

  it('leaves the date out when there is none, so the rate of today applies', async () => {
    await fetchResolvedLaborOperation('op-1', 'veh-1', 'cus-1')
    expect(fetchWithAuth.mock.calls[0][0]).not.toContain('date=')
  })
})
