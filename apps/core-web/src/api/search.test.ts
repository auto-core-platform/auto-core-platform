import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchSearchGroups, searchKeys } from './search'
import * as client from './client'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('fetchSearchGroups', () => {
  beforeEach(() => {
    vi.mocked(client.fetchWithAuth).mockReset()
    vi.mocked(client.fetchWithAuth).mockResolvedValue(
      new Response(''),
    )
  })

  it('sends the query in the POST body and forwards the abort signal', async () => {
    const controller = new AbortController()

    await fetchSearchGroups('RE-2026 0012', undefined, controller.signal).next()

    const [url, init] = vi.mocked(client.fetchWithAuth).mock.calls[0]
    expect([url, init]).toEqual(['/api/search/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: 'RE-2026 0012', lang: 'de' }),
      signal: controller.signal,
    }])
  })

  it('joins the types into one comma-separated parameter', async () => {
    await fetchSearchGroups('golf', ['vehicle', 'stock_vehicle']).next()

    expect(vi.mocked(client.fetchWithAuth).mock.calls[0][1]?.body).toBe(
      '{"q":"golf","types":"vehicle,stock_vehicle","lang":"de"}',
    )
  })

  it('throws when the request fails', async () => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(new Response('{}', { status: 500 }))

    await expect(fetchSearchGroups('golf').next()).rejects.toMatchObject({ status: 500 })
  })

  it('decodes an NDJSON group when UTF-8 bytes are split across chunks', async () => {
    const group = {
      type: 'customer',
      results: [{ type: 'customer', id: 'c1', title: 'Müller', href: '/customers/c1', score: 1, subtitle: null }],
    }
    const bytes = new TextEncoder().encode(`${JSON.stringify(group)}\n`)
    const splitAt = bytes.indexOf(0xc3) + 1
    vi.mocked(client.fetchWithAuth).mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, splitAt))
        controller.enqueue(bytes.slice(splitAt))
        controller.close()
      },
    })))
    const groups = fetchSearchGroups('Mueller')

    await expect(groups.next()).resolves.toEqual({ done: false, value: group })
    await groups.return(undefined)
  })

  it('surfaces a response that ended halfway through a group', async () => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(new Response('{"type":"vehicle"'))

    await expect(fetchSearchGroups('golf').next()).rejects.toThrow('Incomplete search response')
  })
})

describe('searchKeys', () => {
  it('includes the scope, query and types so each combination caches on its own', () => {
    const key = searchKeys.results('site-a', 'golf', undefined)
    expect(key).not.toEqual(searchKeys.results('site-a', 'golf', ['vehicle']))
    expect(key).not.toEqual(searchKeys.results('site-a', 'polo', undefined))
    expect(key).not.toEqual(searchKeys.results('site-b', 'golf', undefined))
  })
})
