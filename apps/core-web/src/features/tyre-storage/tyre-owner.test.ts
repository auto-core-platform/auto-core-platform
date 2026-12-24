import { describe, expect, it } from 'vitest'
import { tyreOwnerNotice } from './tyre-owner'

describe('tyreOwnerNotice (AUT-4161)', () => {
  const sold = { customerId: 'seller', customerName: 'Seller Test', otherHolder: true }

  it('warns when the order belongs to another customer and names the previous owner', () => {
    expect(tyreOwnerNotice(sold, 'buyer')).toEqual({ name: 'Seller Test', previous: true })
  })

  it('takes the vehicle holder as reference without an order', () => {
    expect(tyreOwnerNotice(sold, null)).toEqual({ name: 'Seller Test', previous: true })
    expect(tyreOwnerNotice({ ...sold, otherHolder: false }, undefined)).toBeNull()
  })

  it('stays quiet for the own set, an order of the owner and no set', () => {
    expect(tyreOwnerNotice({ ...sold, customerId: 'buyer', otherHolder: false }, 'buyer')).toBeNull()
    expect(tyreOwnerNotice(sold, 'seller')).toBeNull()
    expect(tyreOwnerNotice(undefined, 'buyer')).toBeNull()
  })

  it('warns without a name for a role without customer.read', () => {
    expect(tyreOwnerNotice({ otherHolder: true }, 'buyer')).toEqual({ name: undefined, previous: true })
  })
})
