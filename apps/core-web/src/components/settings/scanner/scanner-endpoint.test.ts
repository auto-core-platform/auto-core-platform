import { describe, expect, it } from 'vitest'

import { scannerEndpointUrl } from './scanner-endpoint'

describe('scannerEndpointUrl', () => {
  it('returns a complete URL without placeholders', () => {
    const url = scannerEndpointUrl()
    expect(url).toMatch(/^https?:\/\/.+\/api\/integrations\/autoscan\/soap$/)
    expect(url).not.toMatch(/[<>]/)
  })
})
