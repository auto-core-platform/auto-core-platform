import { describe, expect, it } from 'vitest'
import { scrubEmailLinkParams } from '@/sentry/email-link-scrub'

describe('scrubEmailLinkParams', () => {
  it('terminates on a cyclic object and still scrubs it', () => {
    const node: Record<string, unknown> = { url: '/login?mode=signIn&oobCode=SECRETX' }
    node.self = node
    node.children = [{ parent: node, href: '/login?oobCode=SECRETY' }]

    const json = JSON.stringify(scrubEmailLinkParams({ arguments: [node, node] }))

    expect(json).not.toContain('SECRET')
    expect(json).toContain('oobCode=[Filtered]')
  })

  it('returns the same reference when nothing needs scrubbing', () => {
    const value = { data: ['/login?lang2=de', { n: 1 }] }

    expect(scrubEmailLinkParams(value)).toBe(value)
  })
})
