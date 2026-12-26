import { describe, expect, it } from 'vitest'
import { containedNovaFromExisting, containedNovaPatch, containedNovaToPayload } from './contained-nova'

describe('contained NoVA of a purchase (AUT-4568)', () => {
  it('WHEN the field is empty THEN nothing is sent, else the number', () => {
    expect(containedNovaToPayload({ contained_nova_amount: '' })).toEqual({})
    expect(containedNovaToPayload({ contained_nova_amount: '1450.5' })).toEqual({ contained_nova_amount: 1450.5 })
  })

  it('WHEN a stored purchase is loaded THEN its amount fills the field', () => {
    expect(containedNovaFromExisting({ contained_nova_amount: '1450.00' })).toEqual({ contained_nova_amount: '1450.00' })
    expect(containedNovaFromExisting({ contained_nova_amount: null })).toEqual({ contained_nova_amount: '' })
  })

  it('WHEN the amount is 0 THEN nothing is sent', () => {
    expect(containedNovaToPayload({ contained_nova_amount: '0' })).toEqual({})
  })

  it('WHEN the amount is unchanged THEN an update leaves it out', () => {
    expect(containedNovaPatch(1450, JSON.stringify({ contained_nova_amount: 1450 }))).toEqual({})
  })

  it('WHEN the amount is changed or emptied THEN an update sends it', () => {
    const saved = JSON.stringify({ contained_nova_amount: 1450 })
    expect(containedNovaPatch(1500, saved)).toEqual({ contained_nova_amount: 1500 })
    expect(containedNovaPatch(undefined, saved)).toEqual({ contained_nova_amount: null })
  })
})
