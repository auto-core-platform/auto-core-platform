import { describe, expect, it } from 'vitest'
import { isPublicBookingPath, readBookingSlug } from './public-booking-path'

describe('public booking path', () => {
  it('matches /book/<slug> in any letter case', () => {
    expect(isPublicBookingPath('/book/my-shop')).toBe(true)
    expect(isPublicBookingPath('/BOOK/my-shop')).toBe(true)
  })

  it('leaves other pages and look-alike prefixes alone', () => {
    expect(isPublicBookingPath('/booking/x')).toBe(false)
    expect(isPublicBookingPath('/book')).toBe(false)
    expect(isPublicBookingPath('/workshop/planner')).toBe(false)
    expect(isPublicBookingPath('//book/x')).toBe(false)
  })

  it('reads the slug and ignores trailing segments', () => {
    expect(readBookingSlug('/book/my-shop')).toBe('my-shop')
    expect(readBookingSlug('/book/my-shop/extra')).toBe('my-shop')
    expect(readBookingSlug('/book/')).toBe('')
    expect(readBookingSlug('/book/%E0%A4%A')).toBe('%E0%A4%A')
  })
})
