import { act, cleanup, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { useDataTableUrl } from './use-data-table-url'

type Url = ReturnType<typeof useDataTableUrl>
const captured: { current: Url | null } = { current: null }

function Harness() {
  const url = useDataTableUrl()
  useEffect(() => {
    captured.current = url
  })
  const location = useLocation()
  return <span data-testid="url">{`${location.pathname}${location.search}`}</span>
}

const addSort = (current: URLSearchParams) => {
  const next = new URLSearchParams(current)
  next.set('sortField', 'date')
  return { next, replace: true }
}

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  captured.current = null
})

describe('useDataTableUrl.updateSearch', () => {
  it.each([
    ['WHEN the list is still the current page THEN the search params are written to its URL', null, '/finance/credit-notes?sortField=date'],
    ['WHEN the browser path changed after the list rendered THEN the deferred update is dropped', '/sales/invoices', '/finance/credit-notes'],
  ])('%s', (_name, navigatedTo, expectedUrl) => {
    window.history.replaceState(null, '', '/finance/credit-notes')
    render(
      <MemoryRouter initialEntries={['/finance/credit-notes']}>
        <Harness />
      </MemoryRouter>,
    )
    if (navigatedTo) window.history.pushState(null, '', navigatedTo)
    act(() => captured.current?.updateSearch(addSort))
    expect(screen.getByTestId('url').textContent).toBe(expectedUrl)
  })
})
