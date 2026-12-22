import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LeaveNotice } from '@/api/hr'
import { registerGermanUiForTests } from '@/test/german-ui'
import { MechanicLeaveNoticesBanner } from './MechanicLeaveNoticesBanner'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  notices: [] as LeaveNotice[],
  mutate: vi.fn(),
}))

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  useLazyNamespaceBundleReady: () => ({ status: 'ready', retry: vi.fn() }),
}))
vi.mock('@/api/hr', () => ({
  useMyLeaveNotices: () => ({ data: mocks.notices }),
  useMarkMyLeaveNoticeRead: () => ({ mutate: mocks.mutate, isPending: false }),
}))

afterEach(() => {
  cleanup()
  mocks.notices = []
  mocks.mutate.mockReset()
})

function renderBanner() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MechanicLeaveNoticesBanner />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MechanicLeaveNoticesBanner', () => {
  it('renders nothing when there are no unread notices', () => {
    renderBanner()
    expect(screen.queryByTestId('mechanic-leave-notices')).not.toBeInTheDocument()
  })

  it('shows approved, rejected with reason, updated, and office-cancelled notices and marks read', () => {
    mocks.notices = [
      {
        id: 'n-approved',
        leaveRequestId: 'l-1',
        employeeId: 'e-1',
        scope: 'EMPLOYEE',
        kind: 'APPROVED',
        startOn: '2099-07-01',
        endOn: '2099-07-03',
        reason: null,
        createdAt: '2099-06-01T10:00:00.000Z',
      },
      {
        id: 'n-rejected',
        leaveRequestId: 'l-2',
        employeeId: 'e-1',
        scope: 'EMPLOYEE',
        kind: 'REJECTED',
        startOn: '2099-08-01',
        endOn: '2099-08-02',
        reason: 'Hochsaison',
        createdAt: '2099-06-02T10:00:00.000Z',
      },
      {
        id: 'n-updated',
        leaveRequestId: 'l-3',
        employeeId: 'e-1',
        scope: 'EMPLOYEE',
        kind: 'UPDATED',
        startOn: '2099-09-01',
        endOn: '2099-09-05',
        reason: null,
        createdAt: '2099-06-03T10:00:00.000Z',
      },
      {
        id: 'n-cancelled',
        leaveRequestId: 'l-4',
        employeeId: 'e-1',
        scope: 'EMPLOYEE',
        kind: 'CANCELLED_BY_OFFICE',
        startOn: '2099-10-01',
        endOn: '2099-10-02',
        reason: 'Verschoben',
        createdAt: '2099-06-04T10:00:00.000Z',
      },
    ]

    renderBanner()

    expect(screen.getByText('Urlaub genehmigt')).toBeInTheDocument()
    expect(screen.getByText('Urlaub abgelehnt')).toBeInTheDocument()
    expect(screen.getByText('Grund: Hochsaison')).toBeInTheDocument()
    expect(screen.getByText('Urlaub geändert')).toBeInTheDocument()
    expect(screen.getByText('Urlaub storniert')).toBeInTheDocument()
    expect(screen.getByText('Grund: Verschoben')).toBeInTheDocument()

    const dismissButtons = screen.getAllByRole('button', { name: 'Gelesen' })
    fireEvent.click(dismissButtons[0])
    expect(mocks.mutate).toHaveBeenCalledWith('n-approved', expect.any(Object))
  })
})
