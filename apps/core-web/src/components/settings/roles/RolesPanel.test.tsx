import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from '@/api/api-error'
import { useTenantRoles, type TenantRole } from '@/api/tenant-roles'
import deCommon from '../../../../../../locales/de/common.json'
import de from '../../../../../../locales/de/settings.json'
import { permissionLabel } from './permission-areas'
import { RolesPanel } from './RolesPanel'
import { fakeApi, httpError, renderWithClient, role } from './roles.test.support'

vi.mock('@/api/api-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/api-error')>()),
  fetchJsonWithAuth: vi.fn(),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = de.team.roles
const save = deCommon.actions.save

const parts = role({ id: 'r-parts', name: 'Teiledienst', permissionIds: ['stock.read'], memberCount: 3, version: 2 })
const holders = ['anna', 'bert', 'cleo'].map((name) => ({
  memberId: `m-${name}`,
  email: `${name}@autocore.test`,
  firstName: name,
  lastName: null,
  isActive: true,
}))

let stored: TenantRole[]
let api: ReturnType<typeof fakeApi>

function serve(overrides: Record<string, (body: unknown) => unknown> = {}) {
  api = fakeApi({
    'GET /api/tenant-roles': () => ({ data: stored, meta: { total: stored.length, page: 1, limit: 100, totalPages: 1 } }),
    'GET /api/tenant-roles/r-parts/members': () => ({ data: holders }),
    'PATCH /api/tenant-roles/r-parts': () => ({ ...parts, version: 3 }),
    'POST /api/tenant-roles': () => role({ id: 'r-new', name: 'Neu' }),
    'POST /api/tenant-roles/r-parts/archive': () => ({ ...parts, isActive: false }),
    ...overrides,
  })
  vi.mocked(fetchJsonWithAuth).mockImplementation(api.fetch as typeof fetchJsonWithAuth)
}

function Panel() {
  const query = useTenantRoles(true)
  return <RolesPanel roles={query.data} error={query.error} onRetry={() => void query.refetch()} />
}

async function openRole(name: string) {
  renderWithClient(<Panel />)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }))
  return screen.findByRole('dialog')
}

function grantStockReceive(sheet: HTMLElement) {
  fireEvent.click(within(sheet).getByRole('button', { name: new RegExp(texts.areas.warehouse) }))
  fireEvent.click(within(sheet).getByLabelText(permissionLabel('stock.receive', 'de')))
}

beforeEach(() => {
  stored = [parts, role({ id: 'r-admin', name: 'Administration', systemKey: 'ADMIN', permissionIds: ['stock.read'] })]
  serve()
})
afterEach(cleanup)

describe('RolesPanel', () => {
  it('WHEN an ADMIN saves a role assigned to 3 members THEN the 3 members are listed before it is applied', async () => {
    const sheet = await openRole('Teiledienst')
    grantStockReceive(sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: save }))

    const confirm = await screen.findByRole('alertdialog')
    const list = within(confirm).getByRole('list', { name: texts.confirm.members })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(confirm).toHaveTextContent('anna@autocore.test')
    expect(confirm).toHaveTextContent(permissionLabel('stock.receive', 'de'))
    expect(api.writes()).toEqual([])

    fireEvent.click(within(confirm).getByRole('button', { name: texts.confirm.apply }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body).toEqual({
      name: 'Teiledienst',
      permissionIds: ['stock.read', 'stock.receive'],
      expectedVersion: 2,
    })
  })

  it('WHEN the editor is left without Save THEN nothing is changed', async () => {
    const sheet = await openRole('Teiledienst')
    grantStockReceive(sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: deCommon.actions.cancel }))
    fireEvent.click(await screen.findByRole('button', { name: deCommon.discardChanges.confirm }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.writes()).toEqual([])
  })

  it('asks before Cancel throws the draft away', async () => {
    const sheet = await openRole('Teiledienst')
    grantStockReceive(sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: deCommon.actions.cancel }))

    expect(await screen.findByText(deCommon.discardChanges.title)).toBeInTheDocument()
  })

  it('asks before Escape throws the draft away', async () => {
    const sheet = await openRole('Teiledienst')
    grantStockReceive(sheet)
    fireEvent.keyDown(sheet, { key: 'Escape' })

    expect(await screen.findByText(deCommon.discardChanges.title)).toBeInTheDocument()
    expect(api.writes()).toEqual([])
  })

  it('WHEN the save answers 409 THEN a conflict hint offers reload and the draft is kept', async () => {
    serve({
      'PATCH /api/tenant-roles/r-parts': () => {
        throw httpError(409, 'TENANT_ROLE_VERSION_CONFLICT')
      },
    })
    const sheet = await openRole('Teiledienst')
    grantStockReceive(sheet)
    fireEvent.click(within(sheet).getByRole('button', { name: save }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: texts.confirm.apply }))

    expect(await within(sheet).findByText(texts.conflict)).toBeInTheDocument()
    expect(within(sheet).getByLabelText(permissionLabel('stock.receive', 'de'))).toBeChecked()
    expect(within(sheet).getByRole('button', { name: save })).toBeDisabled()

    // Someone else added a right meanwhile: reloading keeps it and the user's own change.
    stored = [{ ...parts, version: 3, permissionIds: ['stock.count', 'stock.read'] }]
    fireEvent.click(within(sheet).getByRole('button', { name: texts.reload }))
    await waitFor(() => expect(within(sheet).queryByText(texts.conflict)).not.toBeInTheDocument())
    fireEvent.click(within(sheet).getByRole('button', { name: save }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: texts.confirm.apply }))
    await waitFor(() => expect(api.writes()).toHaveLength(2))
    expect(api.writes()[1].body).toMatchObject({ expectedVersion: 3 })
    expect((api.writes()[1].body as { permissionIds: string[] }).permissionIds.sort()).toEqual([
      'stock.count',
      'stock.read',
      'stock.receive',
    ])
  })

  it('disables permissions the actor does not hold', async () => {
    const sheet = await openRole('Teiledienst')
    fireEvent.change(within(sheet).getByRole('searchbox'), {
      target: { value: permissionLabel('mechanic.queue.read', 'de') },
    })
    expect(within(sheet).getByLabelText(permissionLabel('mechanic.queue.read', 'de'))).toBeDisabled()
  })

  it('disables archiving an assigned role and names the reason', async () => {
    const sheet = await openRole('Teiledienst')
    expect(within(sheet).getByRole('button', { name: texts.archive.button })).toBeDisabled()
    expect(sheet).toHaveTextContent('Noch 3 Mitgliedern zugewiesen')
  })

  it('archives an unassigned role after a confirmation', async () => {
    stored = [{ ...parts, memberCount: 0 }]
    const sheet = await openRole('Teiledienst')
    fireEvent.click(within(sheet).getByRole('button', { name: texts.archive.button }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: texts.archive.confirm }))
    await waitFor(() => expect(api.writes()[0]?.body).toEqual({ expectedVersion: 2 }))
  })

  it('shows a system role read-only', async () => {
    const sheet = await openRole('Administrator')
    expect(within(sheet).getByLabelText(texts.editor.name)).toHaveAttribute('readonly')
    expect(within(sheet).queryByRole('button', { name: save })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: texts.archive.button })).not.toBeInTheDocument()
  })

  it('creates a role only with a name, without a confirmation', async () => {
    renderWithClient(<Panel />)
    fireEvent.click(await screen.findByRole('button', { name: texts.create }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('button', { name: save })).toBeDisabled()
    fireEvent.change(within(sheet).getByLabelText(texts.editor.name), { target: { value: 'Neu' } })
    fireEvent.click(within(sheet).getByRole('button', { name: save }))
    await waitFor(() => expect(api.writes()[0]?.body).toEqual({ name: 'Neu', permissionIds: [] }))
  })

  it('shows the empty state for a search without a match and an error with retry', async () => {
    renderWithClient(<Panel />)
    await screen.findByRole('button', { name: /Teiledienst/ })
    fireEvent.change(screen.getByRole('searchbox', { name: texts.search }), { target: { value: 'zzz' } })
    expect(screen.getByText(texts.empty)).toBeInTheDocument()

    cleanup()
    serve({
      'GET /api/tenant-roles': () => {
        throw httpError(500, 'INTERNAL_ERROR')
      },
    })
    renderWithClient(<Panel />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: de.team.retry })).toBeInTheDocument()
  })
})
