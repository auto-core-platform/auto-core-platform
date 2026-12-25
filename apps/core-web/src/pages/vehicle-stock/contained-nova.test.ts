import { describe, expect, it } from 'vitest'
import { containedNovaFromExisting, containedNovaToPayload } from './contained-nova'

describe('contained NoVA of a purchase (AUT-4568)', () => {
  it('WHEN the field is empty THEN nothing is sent, else the number', () => {
    expect(containedNovaToPayload({ contained_nova_amount: '' })).toEqual({})
    expect(containedNovaToPayload({ contained_nova_amount: '1450.5' })).toEqual({ contained_nova_amount: 1450.5 })
  })

  it('WHEN a stored purchase is loaded THEN its amount fills the field', () => {
    expect(containedNovaFromExisting({ contained_nova_amount: '1450.00' })).toEqual({ contained_nova_amount: '1450.00' })
    expect(containedNovaFromExisting({ contained_nova_amount: null })).toEqual({ contained_nova_amount: '' })
  })
})
