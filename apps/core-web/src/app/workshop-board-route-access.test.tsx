import * as React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { RequirePermission } from '@/access/RequirePermission'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, request: vi.fn() }))

vi.mock('@/access/use-access', () => ({
  useRetryAccess: () => vi.fn(),
  useAccess: () => mocks.access,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function PageStub({ url }: { url: string }) {
  React.useEffect(() => {
    mocks.request(url)
  }, [url])
  return <p>page</p>
}

const ROUTES = [
  { name: 'board', permission: 'workshop.board.read', url: '/api/workshop/board/active' },
  { name: 'capacity', permission: 'workshop.capacity.read', url: '/api/workshop/capacity' },
] as const

describe.each(ROUTES)('workshop $name route (AUT-1854)', ({ permission, url }) => {
  it.each(['ACCOUNTING', 'TECH'] as const)('sends %s away without any request', (role) => {
    mocks.request.mockClear()
    mocks.access = accessForRole(role)
    render(
      <RequirePermission anyOf={[permission]}>
        <PageStub url={url} />
      </RequirePermission>,
    )
    expect(screen.queryByText('page')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('access.none')
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it('still renders for SALES', () => {
    mocks.request.mockClear()
    mocks.access = accessForRole('SALES')
    render(
      <RequirePermission anyOf={[permission]}>
        <PageStub url={url} />
      </RequirePermission>,
    )
    expect(screen.getByText('page')).toBeInTheDocument()
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })
})
