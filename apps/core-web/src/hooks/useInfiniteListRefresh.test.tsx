import { act, cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { latchScopeExplicitRefresh, resetScopeContextClientForTests } from '@/auth/scope-context-client'
import { useScopeExplicitRefreshRequired } from '@/auth/use-scope-context-digest'
import { useInfiniteListRefresh } from './useInfiniteListRefresh'

function Table({ queryKey }: { queryKey: string[] }) {
  const { needsRefresh } = useInfiniteListRefresh(queryKey)
  return <p>{needsRefresh ? 'refresh' : 'ready'}</p>
}

/** Like a list page: its query key follows the scope, so a scope change builds a new query while it renders. */
function Page() {
  const latched = useScopeExplicitRefreshRequired()
  const queryKey = ['customers', latched ? 'after' : 'before']
  useQuery({ queryKey, queryFn: () => Promise.resolve([]), enabled: false })
  return <Table queryKey={queryKey} />
}

describe('useInfiniteListRefresh', () => {
  afterEach(() => {
    cleanup()
    resetScopeContextClientForTests()
  })

  it('does not update the table while the page renders after a scope change (no React warning)', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>,
    )
    act(() => latchScopeExplicitRefresh())
    expect(screen.getByText('refresh')).toBeTruthy()
    expect(error.mock.calls.flat().join(' ')).not.toContain('Cannot update a component')
    error.mockRestore()
  })
})
