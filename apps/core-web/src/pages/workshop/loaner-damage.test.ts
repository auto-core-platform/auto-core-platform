import { describe, expect, it } from 'vitest'
import { toDamagePayload } from './loaner-damage'

describe('toDamagePayload', () => {
  it('returns undefined without drafts (empty state)', () => {
    expect(toDamagePayload([])).toBeUndefined()
  })

  it('drops the local key and trims the note', () => {
    expect(toDamagePayload([{ key: 'k1', zone: 'REAR_RIGHT', note: ' Kratzer ', photoDataUrl: 'data:image/jpeg;base64,AA==' }])).toEqual([
      { zone: 'REAR_RIGHT', note: 'Kratzer', photoDataUrl: 'data:image/jpeg;base64,AA==' },
    ])
  })
})
