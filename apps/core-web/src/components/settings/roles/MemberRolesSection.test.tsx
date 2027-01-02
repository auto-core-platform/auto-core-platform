import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from '@/api/api-error'
import type { TenantMember } from '@/api/tenant-members'
import { useTenantRoles } from '@/api/tenant-roles'
import de from '../../../../../../locales/de/settings.json'
import { MemberRolesSection } from './MemberRolesSection'
import { permissionLabel } from './permission-areas'
import { fakeApi, httpError, renderWithClient, role } from './roles.test.support'

vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const siteState = vi.hoisted(() => ({ sites: [{ id: 's-1', name: 'Wien' }] }))
vi.mock('@/components/settings/use-assignable-sites', () => ({
  useAssignableSites: () => ({ sites: siteState.sites, error: null, isLoading: false }),
}))

const texts = de.team.roles

const sales = role({ id: 'r-sales', name: 'Verkauf', systemKey: 'SALES', permissionIds: ['customer.read'] })
const tech = role({ id: 'r-tech', name: 'Werkstatt', systemKey: 'TECH', permissionIds: ['mechanic.queue.read'] })
const parts = role({ id: 'r-parts', name: 'Teiledienst', permissionIds: ['stock.read'], version: 4 })
const roles = [sales, tech, parts]

const member = { id: 'm-1', email: 'sam@autocore.test', role: 'SALES', isActive: true } as TenantMember

const assigned = (roleId: string, siteId: string | null = null) => ({
  roleId,
  siteId,
  name: roleId,
  systemKey: null,
  roleVersion: 1,
})
let current: { memberId: string; authorizationVersion: number; assignments: ReturnType<typeof assigned>[] }
let api: ReturnType<typeof fakeApi>

function serve(overrides: Record<string, (body: unknown) => unknown> = {}) {
  api = fakeApi({
    'GET /api/tenant-members/m-1/roles': () => current,
    'GET /api/tenant-roles': () => ({ data: roles, meta: { total: 3, page: 1, limit: 100, totalPages: 1 } }),
    'POST /api/tenant-members/m-1/roles/preview': (body) => {
      const { assignments } = body as { assignments: { roleId: string; siteId: string | null }[] }
      const withParts = assignments.some((a) => a.roleId === 'r-parts' && !a.siteId)
      return {
        before: { permissionIds: ['customer.read'], sites: [] },
        after: { permissionIds: withParts ? ['customer.read', 'stock.read'] : ['customer.read'], sites: [] },
      }
    },
    'PUT /api/tenant-members/m-1/roles': (body) => {
      const { assignments } = body as { assignments: { roleId: string; siteId: string | null }[] }
      current = { ...current, authorizationVersion: 8, assignments: assignments.map((a) => assigned(a.roleId, a.siteId)) }
      return current
    },
    ...overrides,
  })
  vi.mocked(fetchJsonWithAuth).mockImplementation(api.fetch as typeof fetchJsonWithAuth)
}

const onSaved = vi.fn()
const onDirtyChange = vi.fn()

function renderSection(props: { locked?: boolean } = {}) {
  renderWithClient(
    <MemberRolesSection
      member={member}
      roles={roles}
      locked={props.locked ?? false}
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
    />,
  )
  return screen.findByRole('checkbox', { name: 'Teiledienst' })
}

const saveButton = () => screen.getByRole('button', { name: texts.member.save })

beforeEach(() => {
  siteState.sites = [{ id: 's-1', name: 'Wien' }]
  current = { memberId: 'm-1', authorizationVersion: 7, assignments: [assigned('r-sales')] }
  onSaved.mockClear()
  serve()
})
afterEach(cleanup)

/** The section with the role list from the query cache, as the member sheet renders it. */
function LiveSection() {
  const { data } = useTenantRoles(true)
  return data ? (
    <MemberRolesSection member={member} roles={data} locked={false} onSaved={onSaved} onDirtyChange={onDirtyChange} />
  ) : null
}

describe('MemberRolesSection', () => {
  it('saves several roles only on Save, with the versions the draft was made from', async () => {
    fireEvent.click(await renderSection())
    expect(api.writes()).toEqual([])
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)

    fireEvent.click(saveButton())
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(api.writes()[0].body).toEqual({
      expectedMemberVersion: 7,
      assignments: [
        { roleId: 'r-parts', siteId: null, expectedRoleVersion: 4 },
        { roleId: 'r-sales', siteId: null, expectedRoleVersion: 1 },
      ],
    })
  })

  it('shows the total permissions before and after the change', async () => {
    const box = await renderSection()
    expect(await screen.findByText('Rechte: 1 → 1')).toBeInTheDocument()
    fireEvent.click(box)
    expect(await screen.findByText('Rechte: 1 → 2')).toBeInTheDocument()
    const rights = screen.getByTestId('member-rights')
    expect(rights).toHaveTextContent(`+ ${permissionLabel('stock.read', 'de')}`)
    expect(rights).not.toHaveTextContent(permissionLabel('customer.read', 'de'))
    fireEvent.click(screen.getByRole('button', { name: texts.member.showAll }))
    expect(rights).toHaveTextContent(permissionLabel('customer.read', 'de'))
  })

  it('hides the site choice with one site', async () => {
    await renderSection()
    expect(screen.queryByRole('checkbox', { name: texts.member.allSites })).not.toBeInTheDocument()
  })

  it('assigns a role for a single site and needs a system role for all sites then', async () => {
    siteState.sites = [
      { id: 's-1', name: 'Wien' },
      { id: 's-2', name: 'Graz' },
    ]
    fireEvent.click(await renderSection())
    const choice = screen.getByRole('group', { name: 'Standorte für Teiledienst' })
    fireEvent.click(within(choice).getByRole('checkbox', { name: 'Graz' }))
    expect(within(choice).getByRole('checkbox', { name: texts.member.allSites })).not.toBeChecked()
    fireEvent.click(saveButton())
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body).toMatchObject({
      assignments: [
        { roleId: 'r-parts', siteId: 's-2' },
        { roleId: 'r-sales', siteId: null },
      ],
    })

    // Without the system role the site role is not enough (ADR-0034 §2a).
    fireEvent.click(screen.getByRole('checkbox', { name: 'Verkauf' }))
    expect(saveButton()).toBeDisabled()
    expect(screen.getByText(texts.blocked.needsSystemRole)).toBeInTheDocument()
  })

  it('does not offer a role with permissions the actor does not hold', async () => {
    await renderSection()
    expect(screen.getByRole('checkbox', { name: 'Mechaniker' })).toBeDisabled()
  })

  it('keeps the draft after a 409 and saves it on top of the reloaded set', async () => {
    serve({
      'PUT /api/tenant-members/m-1/roles': () => {
        throw httpError(409, 'TENANT_MEMBER_ROLES_CONFLICT')
      },
    })
    fireEvent.click(await renderSection())
    fireEvent.click(saveButton())
    expect(await screen.findByText(texts.conflict)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Teiledienst' })).toBeChecked()
    expect(saveButton()).toBeDisabled()

    // Meanwhile somebody removed the sales role: the reload must not bring it back.
    current = { memberId: 'm-1', authorizationVersion: 9, assignments: [] }
    fireEvent.click(screen.getByRole('button', { name: texts.reload }))
    await waitFor(() => expect(screen.queryByText(texts.conflict)).not.toBeInTheDocument())
    expect(screen.getByRole('checkbox', { name: 'Verkauf' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Teiledienst' })).toBeChecked()
  })

  it('is read-only for a locked member', async () => {
    const box = await renderSection({ locked: true })
    expect(box).toBeDisabled()
    expect(screen.queryByRole('button', { name: texts.member.save })).not.toBeInTheDocument()
  })

  it('asks for a new comparison and drops an archived role when a conflict is reloaded', async () => {
    let listed = roles
    serve({
      'GET /api/tenant-roles': () => ({ data: listed, meta: { total: 3, page: 1, limit: 100, totalPages: 1 } }),
      'PUT /api/tenant-members/m-1/roles': () => {
        throw httpError(409, 'TENANT_ROLE_ARCHIVED')
      },
    })
    renderWithClient(<LiveSection />)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Teiledienst' }))
    fireEvent.click(saveButton())
    expect(await screen.findByText(texts.conflict)).toBeInTheDocument()

    // The role is gone now: its box disappears, so it must not stay in the draft.
    listed = [sales, tech]
    fireEvent.click(screen.getByRole('button', { name: texts.reload }))
    await waitFor(() => expect(screen.queryByText(texts.conflict)).not.toBeInTheDocument())
    expect(screen.queryByRole('checkbox', { name: 'Teiledienst' })).not.toBeInTheDocument()
    expect(screen.getByText(texts.blocked.unchanged)).toBeInTheDocument()
  })

  it('lets the roles of a deactivated member be removed', async () => {
    renderWithClient(
      <MemberRolesSection
        member={{ ...member, isActive: false }}
        roles={roles}
        locked={false}
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
      />,
    )
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Verkauf' }))
    fireEvent.click(saveButton())
    await waitFor(() => expect(api.writes()[0]?.body).toMatchObject({ assignments: [] }))
  })

  it('searches a long role list and keeps ticked roles in it', async () => {
    const many = [...roles, ...Array.from({ length: 10 }, (_, i) => role({ id: `r-${i}`, name: `Zusatz ${i}` }))]
    renderWithClient(
      <MemberRolesSection member={member} roles={many} locked={false} onSaved={onSaved} onDirtyChange={onDirtyChange} />,
    )
    fireEvent.change(await screen.findByRole('searchbox', { name: texts.search }), { target: { value: 'teile' } })
    expect(screen.getByRole('checkbox', { name: 'Teiledienst' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Verkauf' })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: 'Zusatz 1' })).not.toBeInTheDocument()
  })

  it('offers a retry when the roles of the member cannot be loaded', async () => {
    serve({
      'GET /api/tenant-members/m-1/roles': () => {
        throw httpError(500, 'INTERNAL_ERROR')
      },
    })
    renderWithClient(
      <MemberRolesSection member={member} roles={roles} locked={false} onSaved={onSaved} onDirtyChange={onDirtyChange} />,
    )
    expect(await screen.findByRole('button', { name: de.team.retry })).toBeInTheDocument()
  })
})
