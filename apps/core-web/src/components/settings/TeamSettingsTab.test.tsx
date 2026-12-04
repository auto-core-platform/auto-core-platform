import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTenantMembers } from '@/api/tenant-members'
import { toast } from 'sonner'
import deSettings from '../../../../../locales/de/settings.json'
import { TeamSettingsTab } from './TeamSettingsTab'

const updateMutateAsync = vi.fn()
const inviteMutateAsync = vi.fn()

const tenantMembersResult = {
  data: {
    data: [
      {
        id: 'member-1',
        email: 'owner@autocore.test',
        firstName: 'Sam',
        lastName: 'Owner',
        role: 'TECH',
        isActive: true,
      },
    ],
    meta: { total: 0, page: 1, limit: 100, totalPages: 1 },
  },
  error: null,
  isLoading: false,
  refetch: vi.fn(),
}

vi.mock('@/api/tenant-members', () => ({
  useTenantMembers: vi.fn(() => tenantMembersResult),
  useInviteTenantMember: () => ({ mutateAsync: inviteMutateAsync, isPending: false }),
  useUpdateTenantMember: () => ({ mutateAsync: updateMutateAsync, isPending: false }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/components/data-table/DataTable', () => ({
  DataTable: ({
    data,
    rowBehaviour,
  }: {
    data: Array<{ id: string; email: string }>
    rowBehaviour?: { onRowClick?: (row: { id: string; email: string }) => void }
  }) => (
    <div>
      {data.map((member) => (
        <button key={member.id} type='button' onClick={() => rowBehaviour?.onRowClick?.(member)}>
          {member.email}
        </button>
      ))}
    </div>
  ),
}))

describe('TeamSettingsTab', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    updateMutateAsync.mockReset()
    inviteMutateAsync.mockReset()
  })

  it('keeps the invite action and renders no heading of its own (AUT-1165)', () => {
    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    expect(screen.queryByRole('heading', { name: deSettings.tabs.team })).not.toBeInTheDocument()
    expect(screen.queryByText('Mandantenbenutzer einladen und ihre Mitgliedsrollen verwalten.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'owner@autocore.test' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.team.inviteButton })).toBeInTheDocument()
    expect(vi.mocked(useTenantMembers)).toHaveBeenCalledWith({
      includeInactive: true,
      limit: 100,
    })
  })

  it('surfaces a toast error when member role updates fail', async () => {
    updateMutateAsync.mockRejectedValueOnce(new Error('Role update failed'))

    render(
      <MemoryRouter>
        <TeamSettingsTab />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'owner@autocore.test' }))

    await screen.findByText(deSettings.team.sheet.title)
    const trigger = await screen.findByLabelText(deSettings.team.sheet.roleAria)
    expect(trigger).toHaveTextContent('Mechaniker')
    expect(trigger).not.toHaveTextContent('TECH')
    // Radix Select opens on pointer down and needs the pointer capture API, which jsdom lacks.
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(await screen.findByRole('option', { name: 'Administrator' }))

    await waitFor(() => {
      expect(updateMutateAsync).toHaveBeenCalledWith({
        id: 'member-1',
        data: { role: 'ADMIN' },
      })
    })

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(deSettings.team.toast.roleFailed)
    })
  })
})