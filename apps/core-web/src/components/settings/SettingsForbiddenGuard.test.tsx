import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import { SettingsForbiddenGuard } from './SettingsForbiddenGuard'

function List({ failWith }: { failWith: unknown }) {
  const { data, isLoading } = useQuery({
    queryKey: ['settings-list'],
    queryFn: () => (failWith ? Promise.reject(failWith) : Promise.resolve(['row'])),
    retry: false,
  })
  if (isLoading) return <p>loading</p>
  return <p>{data?.length ? 'Rows' : 'Keine Ergebnisse.'}</p>
}

function renderList(failWith: unknown) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsForbiddenGuard>
        <List failWith={failWith} />
      </SettingsForbiddenGuard>
    </QueryClientProvider>,
  )
}

describe('SettingsForbiddenGuard (AUT-2275)', () => {
  it('shows the no-access state for a 403 and never the empty list', async () => {
    renderList({ status: 403 })
    expect(await screen.findByText(deCommon.access.none)).toBeInTheDocument()
    expect(screen.queryByText('Keine Ergebnisse.')).not.toBeInTheDocument()
  })

  it('keeps the list for a successful load', async () => {
    renderList(null)
    expect(await screen.findByText('Rows')).toBeInTheDocument()
    expect(screen.queryByText(deCommon.access.none)).not.toBeInTheDocument()
  })

  it('keeps the list for other failures (500)', async () => {
    renderList({ status: 500 })
    expect(await screen.findByText('Keine Ergebnisse.')).toBeInTheDocument()
    expect(screen.queryByText(deCommon.access.none)).not.toBeInTheDocument()
  })
})
