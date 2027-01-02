import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from '@/api/api-error'
import de from '../../../../../locales/de/settings.json'
import { fakeApi, httpError, renderWithClient, role } from './roles/roles.test.support'
import { TeamSettingsPanel } from './TeamSettingsPanel'

vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))
const state = vi.hoisted(() => ({ role: 'ADMIN' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role as 'ADMIN') }
})
vi.mock('./TeamSettingsTab', () => ({ TeamSettingsTab: () => <p>member list</p> }))

const rolesTab = () => screen.queryByRole('tab', { name: de.team.roles.tab })

function serve(answer: () => unknown) {
  const api = fakeApi({ 'GET /api/tenant-roles': answer })
  vi.mocked(fetchJsonWithAuth).mockImplementation(api.fetch as typeof fetchJsonWithAuth)
  return api
}

const page = () => ({ data: [role({ id: 'r', name: 'Lager' })], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })

afterEach(cleanup)

describe('TeamSettingsPanel', () => {
  it('offers the roles tab to a role manager', async () => {
    state.role = 'ADMIN'
    serve(page)
    renderWithClient(<TeamSettingsPanel />)
    expect(await screen.findByRole('tab', { name: de.team.roles.tab })).toBeInTheDocument()
  })

  it('shows no roles section to a SALES member and asks the role API nothing', () => {
    state.role = 'SALES'
    const api = serve(page)
    renderWithClient(<TeamSettingsPanel />)
    expect(screen.getByText('member list')).toBeInTheDocument()
    expect(rolesTab()).not.toBeInTheDocument()
    expect(api.calls).toEqual([])
  })

  it('hides the roles section when the API refuses the role list', async () => {
    state.role = 'ADMIN'
    serve(() => {
      throw httpError(403, 'FORBIDDEN_PERMISSION')
    })
    renderWithClient(<TeamSettingsPanel />)
    await waitFor(() => expect(rolesTab()).not.toBeInTheDocument())
    expect(screen.getByText('member list')).toBeInTheDocument()
  })
})
