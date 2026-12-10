import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findPlateConflict } from './vehicle-plate-conflict'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('./client', () => ({ fetchWithAuth }))

const golf = {
  id: 'veh-golf',
  make: 'VW',
  model: 'Golf VII',
  plate: 'W-12345AB',
  customer: { type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann' },
}

function respond(data: unknown[], ok = true) {
  fetchWithAuth.mockResolvedValue({ ok, json: async () => ({ data }) })
}

describe('findPlateConflict', () => {
  beforeEach(() => fetchWithAuth.mockReset())

  it('finds the vehicle that carries the same normalized plate and names its customer', async () => {
    respond([golf])
    await expect(findPlateConflict('W 12345 AB')).resolves.toEqual({
      id: 'veh-golf', make: 'VW', model: 'Golf VII', plate: 'W-12345AB', customerName: 'Max Mustermann',
    })
    expect(fetchWithAuth.mock.calls[0][0]).toContain('search=W12345AB')
  })

  it('ignores partial matches and the vehicle being edited', async () => {
    respond([{ ...golf, id: 'veh-other', plate: 'W-12345ABC' }, golf])
    await expect(findPlateConflict('W 12345 AB', 'veh-golf')).resolves.toBeNull()
  })

  it('does not look up an empty plate and never blocks when the lookup fails', async () => {
    await expect(findPlateConflict('  - ')).resolves.toBeNull()
    expect(fetchWithAuth).not.toHaveBeenCalled()
    respond([], false)
    await expect(findPlateConflict('W 1')).resolves.toBeNull()
  })

  it('returns null when the request itself fails', async () => {
    fetchWithAuth.mockRejectedValueOnce(new Error('offline'))
    await expect(findPlateConflict('W 1')).resolves.toBeNull()
  })
})
