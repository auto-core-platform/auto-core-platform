import { describe, expect, it } from 'vitest'
import { orderLoadFailure } from './order-load-failure'

const answer = (status: number, data?: Record<string, unknown>) => Object.assign(new Error('x'), { status, data })
const AT_OTHER_SITE = { code: 'WORKSHOP_ORDER_AT_OTHER_SITE', siteId: 'site-wien', siteName: 'Wien' }

describe('orderLoadFailure', () => {
  it('names the other site for its 404 code', () => {
    expect(orderLoadFailure(answer(404, AT_OTHER_SITE))).toEqual({ kind: 'otherSite', siteId: 'site-wien', siteName: 'Wien' })
  })

  it('is "not found" for any other 404, also when the site is missing from the answer', () => {
    expect(orderLoadFailure(answer(404, { code: 'HTTP_404' }))).toEqual({ kind: 'notFound' })
    expect(orderLoadFailure(answer(404, { code: AT_OTHER_SITE.code }))).toEqual({ kind: 'notFound' })
  })

  it.each([
    ['a server error', answer(500)],
    ['an unavailable server', answer(503)],
    ['a refused request', answer(403)],
    ['no network', new TypeError('Failed to fetch')],
    ['a paused read without an error', null],
  ])('is "not loaded", never "not found", for %s', (_case, error) => {
    expect(orderLoadFailure(error)).toEqual({ kind: 'loadFailed' })
  })
})
