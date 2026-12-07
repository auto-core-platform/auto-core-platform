import { afterEach, describe, expect, it, vi } from 'vitest'

import { scannerEndpointUrl } from './scanner-endpoint'

describe('scannerEndpointUrl', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('uses the direct core-api origin when configured', () => {
    vi.stubEnv('VITE_SOCKET_BASE_URL', 'https://core-api-123.a.run.app/')
    expect(scannerEndpointUrl()).toBe('https://core-api-123.a.run.app/api/integrations/autoscan/soap')
  })

  it('falls back to a complete URL without placeholders', () => {
    vi.stubEnv('VITE_SOCKET_BASE_URL', '')
    const url = scannerEndpointUrl()
    expect(url).toMatch(/^https?:\/\/.+\/api\/integrations\/autoscan\/soap$/)
    expect(url).not.toMatch(/[<>]/)
  })
})
