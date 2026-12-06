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
  it('WHEN the list is still the current page THEN the search params are written to its URL', () => {
    window.history.replaceState(null, '', '/finance/credit-notes')
    render(
      <MemoryRouter initialEntries={['/finance/credit-notes']}>
        <Harness />
      </MemoryRouter>,
    )
    act(() => captured.current?.updateSearch(addSort))
    expect(screen.getByTestId('url')).toHaveTextContent('/finance/credit-notes?sortField=date')
  })

  it('WHEN the browser path changed after the list rendered THEN the deferred update is dropped', () => {
    window.history.replaceState(null, '', '/finance/credit-notes')
    render(
      <MemoryRouter initialEntries={['/finance/credit-notes']}>
        <Harness />
      </MemoryRouter>,
    )
    window.history.pushState(null, '', '/sales/invoices')
    act(() => captured.current?.updateSearch(addSort))
    expect(screen.getByTestId('url')).toHaveTextContent(/^\/finance\/credit-notes$/)
  })
})
