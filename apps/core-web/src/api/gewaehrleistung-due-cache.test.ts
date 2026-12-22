import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { dropGewaehrleistungDueLists } from './gewaehrleistung-due-cache'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'

describe('dropGewaehrleistungDueLists (AUT-3663)', () => {
  it('drops lists that are not on screen and only marks a visible one outdated', () => {
    const client = new QueryClient()
    const hidden = vehicleGewaehrleistungKeys.cursorList({ followUpStand: 'ACTIVE' })
    const shown = vehicleGewaehrleistungKeys.cursorList({ followUpStand: 'DONE' })
    client.setQueryData(hidden, { pages: [], pageParams: [] })
    client.setQueryData(shown, { pages: [], pageParams: [] })
    const unsubscribe = new QueryObserver(client, { queryKey: shown, staleTime: 'static' }).subscribe(() => {})

    dropGewaehrleistungDueLists(client)

    expect(client.getQueryData(hidden)).toBeUndefined()
    expect(client.getQueryState(shown)?.isInvalidated).toBe(true)
    unsubscribe()
  })
})
