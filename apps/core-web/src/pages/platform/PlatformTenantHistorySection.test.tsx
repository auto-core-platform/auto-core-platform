import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { usePlatformTenantHistory } from '@/api/platform-tenants'
import dePlatform from '../../../../../locales/de/platform.json'
import { PlatformTenantHistorySection } from './PlatformTenantHistorySection'

vi.mock('@/api/platform-tenants', () => ({
  usePlatformTenantHistory: vi.fn(),
}))

const H = dePlatform.tenants.history
const refetch = vi.fn()

function mockHistory(result: Partial<ReturnType<typeof usePlatformTenantHistory>>) {
  vi.mocked(usePlatformTenantHistory).mockReturnValue({
    data: undefined,
    error: null,
    isLoading: false,
    refetch,
    ...result,
  } as ReturnType<typeof usePlatformTenantHistory>)
}

describe('PlatformTenantHistorySection', () => {
  it('shows who changed what and when, newest first', () => {
    mockHistory({
      data: {
        data: [
          {
            id: 'log-2',
            action: 'UPDATE',
            actorUserId: 'u1',
            actorEmail: 'root@example.com',
            occurredAt: '2026-12-08T08:00:00.000Z',
            changes: [{ field: 'isActive', before: 'true', after: 'false' }],
          },
          {
            id: 'log-1',
            action: 'CREATE',
            actorUserId: 'u1',
            actorEmail: 'root@example.com',
            occurredAt: '2026-12-01T08:00:00.000Z',
            changes: [{ field: 'name', before: null, after: '"North Branch"' }],
          },
        ],
      },
    } as never)

    render(<PlatformTenantHistorySection tenantId='tenant-1' />)

    expect(screen.getByRole('heading', { name: H.title })).toBeInTheDocument()
    const entries = screen.getAllByTestId('platform-tenant-history-entry')
    expect(entries).toHaveLength(2)
    expect(entries[0]).toHaveTextContent('root@example.com')
    expect(entries[0]).toHaveTextContent(H.updated)
    expect(entries[0]).toHaveTextContent(
      `${H.fields.isActive}: ${dePlatform.tenants.form.statusActive} → ${dePlatform.tenants.form.statusInactive}`,
    )
    expect(entries[1]).toHaveTextContent(H.created)
    expect(entries[1]).toHaveTextContent(`${H.fields.name}: North Branch`)
  })

  it('shows an empty state without entries', () => {
    mockHistory({ data: { data: [] } } as never)

    render(<PlatformTenantHistorySection tenantId='tenant-1' />)

    expect(screen.getByTestId('platform-tenant-history-empty')).toHaveTextContent(H.emptyState)
  })

  it('shows an error with retry when loading fails', () => {
    mockHistory({ error: new Error('boom') })

    render(<PlatformTenantHistorySection tenantId='tenant-1' />)

    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('platform-tenant-history-empty')).not.toBeInTheDocument()
  })
})
