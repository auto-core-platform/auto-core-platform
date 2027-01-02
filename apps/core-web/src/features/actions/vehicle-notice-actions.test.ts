import { describe, expect, it } from 'vitest'
import { createVehicleNoticeActions } from './vehicle-notice-actions'

const t = ((key: string) => key) as never
const notice = (type: string, status = 'OPEN') => ({ type, status }) as never

describe('vehicle notice actions', () => {
  it('WHEN a HU/AU date is open THEN it can be marked done (AUT-4309)', () => {
    const { markDone, edit } = createVehicleNoticeActions(t)

    expect(markDone.isEnabled(notice('HU_AU_DUE'))).toBe(true)
    expect(markDone.isEnabled(notice('HU_AU_DUE', 'DONE'))).toBe(false)
    expect(edit.isEnabled(notice('HU_AU_DUE'))).toBe(false)
  })
})
