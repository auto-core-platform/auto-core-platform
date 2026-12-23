import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MechanicShell } from './MechanicShell'

const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn(), disconnect: vi.fn(), connect: vi.fn(), active: false }))
const io = vi.hoisted(() => vi.fn(() => socket))
vi.mock('socket.io-client', () => ({ io }))
vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn(() => new Promise(() => {})) }))
vi.mock('@/auth/AuthProvider', () => {
  const user = { getIdToken: () => Promise.resolve('token') }
  return { useAuth: () => ({ user, loading: false, signOutUser: vi.fn() }) }
})
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('TECH') }
})

afterEach(cleanup)

describe('MechanicShell live connection (AUT-3186)', () => {
  it('connects to the dashboard realtime namespace like the office shell, and disconnects on unmount', async () => {
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/mechanic/queue']}>
          <MechanicShell activeTenant={null} userEmail={null} onSignOut={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() =>
      expect(io).toHaveBeenCalledWith(
        'http://127.0.0.1:3000/dashboard-realtime',
        expect.objectContaining({ path: '/api/socket.io' }),
      ),
    )
    view.unmount()
    expect(socket.disconnect).toHaveBeenCalled()
  })
})
