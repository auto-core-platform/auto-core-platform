import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from '@/api/api-error'
import { useTenantRoles, type TenantRole } from '@/api/tenant-roles'
import deCommon from '../../../../../../locales/de/common.json'
import de from '../../../../../../locales/de/settings.json'
import en from '../../../../../../locales/en/settings.json'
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
const templates = texts.templates
const save = deCommon.actions.save

// `mechanic.queue.read` is a right the mocked admin does not hold.
const NOT_HELD = 'mechanic.queue.read'
const served = [
  { key: 'PARTS', permissionIds: ['stock.read', 'stock.adjust'] },
  { key: 'RECEPTION', permissionIds: ['customer.read'] },
  { key: 'MANAGEMENT', permissionIds: ['stock.read', NOT_HELD] },
]

let stored: TenantRole[]
let api: ReturnType<typeof fakeApi>

function serve(overrides: Record<string, (body: unknown) => unknown> = {}) {
  api = fakeApi({
    'GET /api/tenant-roles': () => ({ data: stored, meta: { total: stored.length, page: 1, limit: 100, totalPages: 1 } }),
    'GET /api/tenant-roles/templates': () => ({ data: served }),
    'GET /api/tenant-roles/r-copy/members': () => ({ data: [] }),
    'PATCH /api/tenant-roles/r-copy': () => stored[0],
    'POST /api/tenant-roles': () => role({ id: 'r-new', name: 'Neu' }),
    ...overrides,
  })
  vi.mocked(fetchJsonWithAuth).mockImplementation(api.fetch as typeof fetchJsonWithAuth)
}

function Panel() {
  const query = useTenantRoles(true)
  return <RolesPanel roles={query.data} error={query.error} onRetry={() => void query.refetch()} />
}

async function openNew() {
  renderWithClient(<Panel />)
  fireEvent.click(await screen.findByRole('button', { name: texts.create }))
  return screen.findByRole('dialog')
}

async function openCopy() {
  renderWithClient(<Panel />)
  fireEvent.click(await screen.findByRole('button', { name: /Lagerkopie/ }))
  return screen.findByRole('dialog')
}

async function choose(sheet: HTMLElement, name: string) {
  fireEvent.click(within(sheet).getByRole('radio', { name: templates.fromTemplate }))
  fireEvent.click(within(sheet).getByRole('combobox', { name: templates.select }))
  fireEvent.click(await screen.findByRole('option', { name }))
}

const search = (sheet: HTMLElement, id: string) =>
  fireEvent.change(within(sheet).getByRole('searchbox'), { target: { value: permissionLabel(id, 'de') } })

const box = (sheet: HTMLElement, id: string) => {
  search(sheet, id)
  return within(sheet).getByRole('checkbox', { name: permissionLabel(id, 'de') })
}

const name = (sheet: HTMLElement) => within(sheet).getByLabelText(texts.editor.name)
const saveButton = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: save })

async function saved() {
  await waitFor(() => expect(api.writes()).toHaveLength(1))
  return api.writes()[0].body as { name: string; permissionIds: string[]; templateKey?: string }
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  stored = [role({ id: 'r-copy', name: 'Lagerkopie', permissionIds: ['stock.read'], templateKey: 'PARTS' })]
  serve()
})
afterEach(cleanup)

describe('role templates', () => {
  it('WHEN a template is chosen THEN name, its rights and its hint are filled in and templateKey is sent', async () => {
    const sheet = await openNew()
    await choose(sheet, templates.PARTS.name)

    expect(name(sheet)).toHaveValue(templates.PARTS.name)
    expect(sheet).toHaveTextContent(templates.PARTS.audience)
    fireEvent.click(saveButton(sheet))
    expect(await saved()).toEqual({
      name: templates.PARTS.name,
      permissionIds: ['stock.read', 'stock.adjust'],
      templateKey: 'PARTS',
    })
  })

  it('WHEN the template is switched twice after manual ticks THEN exactly the last template is ticked', async () => {
    const sheet = await openNew()
    await choose(sheet, templates.PARTS.name)
    fireEvent.click(box(sheet, 'stock.count'))
    await choose(sheet, templates.RECEPTION.name)
    await choose(sheet, templates.PARTS.name)
    await choose(sheet, templates.RECEPTION.name)

    expect(name(sheet)).toHaveValue(templates.RECEPTION.name)
    fireEvent.click(saveButton(sheet))
    expect(await saved()).toMatchObject({ permissionIds: ['customer.read'], templateKey: 'RECEPTION' })
  })

  it('WHEN the user typed a name THEN choosing and leaving a template keeps it', async () => {
    const sheet = await openNew()
    fireEvent.change(name(sheet), { target: { value: 'Mein Lager' } })
    await choose(sheet, templates.PARTS.name)
    expect(name(sheet)).toHaveValue('Mein Lager')
    fireEvent.click(within(sheet).getByRole('radio', { name: templates.empty }))
    expect(name(sheet)).toHaveValue('Mein Lager')
  })

  it('WHEN switching back to empty THEN rights and template name are cleared and no templateKey is sent', async () => {
    const sheet = await openNew()
    await choose(sheet, templates.PARTS.name)
    fireEvent.click(within(sheet).getByRole('radio', { name: templates.empty }))

    expect(name(sheet)).toHaveValue('')
    expect(box(sheet, 'stock.read')).not.toBeChecked()
    fireEvent.change(name(sheet), { target: { value: 'Neu' } })
    fireEvent.click(saveButton(sheet))
    expect(await saved()).toEqual({ name: 'Neu', permissionIds: [] })
  })

  it('WHEN the templates cannot be loaded THEN a retry loads them', async () => {
    let fail = true
    serve({
      'GET /api/tenant-roles/templates': () => {
        if (fail) throw httpError(500, 'INTERNAL_ERROR')
        return { data: served }
      },
    })
    const sheet = await openNew()
    fireEvent.click(within(sheet).getByRole('radio', { name: templates.fromTemplate }))
    expect(await within(sheet).findByText(templates.loadFailed)).toBeInTheDocument()
    fail = false
    fireEvent.click(within(sheet).getByRole('button', { name: de.team.retry }))
    await waitFor(() => expect(within(sheet).queryByText(templates.loadFailed)).not.toBeInTheDocument())
  })

  it('WHEN an existing role is edited THEN no template choice is offered', async () => {
    const sheet = await openCopy()
    expect(within(sheet).queryByRole('radio', { name: templates.fromTemplate })).not.toBeInTheDocument()
  })

  it('has a German and an English name and sentence for every template', () => {
    for (const key of ['PARTS', 'RECEPTION', 'WORKSHOP_MANAGER', 'CAR_SALES', 'VEHICLE_DISPOSITION', 'MANAGEMENT'] as const) {
      for (const catalog of [de, en]) {
        expect(catalog.team.roles.templates[key].name).toBeTruthy()
        expect(catalog.team.roles.templates[key].audience).toMatch(/\.$/)
      }
    }
  })

  it('marks sensitive rights, and a closed area that holds ticked ones', async () => {
    const sheet = await openNew()
    await choose(sheet, templates.PARTS.name)
    expect(within(sheet).getByRole('button', { name: new RegExp(texts.areas.warehouse) })).toHaveTextContent('1 sensibel')

    expect(box(sheet, 'stock.adjust')).toHaveAccessibleDescription(texts.sensitive.stockCorrection)
    for (const [id, category] of [
      ['invoice.issue', texts.sensitive.discount],
      ['stock.cost.read', texts.sensitive.purchasePrice],
      ['credit_note.void', texts.sensitive.cancel],
      ['finance.lock_date.advance', texts.sensitive.monthClose],
    ] as const) {
      expect(box(sheet, id)).toHaveAccessibleDescription(category)
    }
    expect(box(sheet, 'stock.read')).not.toHaveAccessibleDescription()
  })

  it('WHEN the draft holds a right the admin lacks THEN it is named and Save is off until it is unticked', async () => {
    const sheet = await openNew()
    await choose(sheet, templates.MANAGEMENT.name)

    const list = within(sheet).getByRole('list', { name: texts.missing })
    expect(list).toHaveTextContent(permissionLabel(NOT_HELD, 'de'))
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(saveButton(sheet)).toBeDisabled()
    expect(saveButton(sheet)).toHaveAccessibleDescription(texts.blocked.notHeld)

    fireEvent.click(box(sheet, NOT_HELD))
    expect(within(sheet).queryByRole('list', { name: texts.missing })).not.toBeInTheDocument()
    expect(saveButton(sheet)).toBeEnabled()
  })

  it('WHEN the server refuses a right THEN it is named and Save stays off while it is ticked', async () => {
    serve({
      'POST /api/tenant-roles': () => {
        throw Object.assign(new Error('refused'), {
          status: 403,
          data: { code: 'TENANT_ROLE_PERMISSION_NOT_HELD', missingPermissionIds: ['stock.adjust'] },
        })
      },
    })
    const sheet = await openNew()
    await choose(sheet, templates.PARTS.name)
    fireEvent.click(saveButton(sheet))

    const list = await within(sheet).findByRole('list', { name: texts.missing })
    expect(list).toHaveTextContent(permissionLabel('stock.adjust', 'de'))
    expect(saveButton(sheet)).toBeDisabled()
    fireEvent.click(box(sheet, 'stock.adjust'))
    expect(saveButton(sheet)).toBeEnabled()
  })
})

describe('new rights in the template', () => {
  const copy = (newTemplatePermissionIds: string[], version = 1) =>
    role({ id: 'r-copy', name: 'Lagerkopie', permissionIds: ['stock.read'], templateKey: 'PARTS', version, newTemplatePermissionIds })
  const hint = (sheet: HTMLElement) => within(sheet).queryByRole('region', { name: texts.newInTemplate.title })

  it('WHEN the admin adds them THEN only held ones go into the draft and nothing is saved by itself', async () => {
    stored = [copy(['stock.move', NOT_HELD])]
    const sheet = await openCopy()
    expect(hint(sheet)).toHaveTextContent(permissionLabel('stock.move', 'de'))
    expect(hint(sheet)).toHaveTextContent(permissionLabel(NOT_HELD, 'de'))
    expect(saveButton(sheet)).toBeDisabled()

    fireEvent.click(within(sheet).getByRole('button', { name: texts.newInTemplate.add }))
    expect(api.writes()).toEqual([])
    expect(hint(sheet)).not.toHaveTextContent(permissionLabel('stock.move', 'de'))
    expect(hint(sheet)).toHaveTextContent(texts.newInTemplate.notHeld)

    // Unticked again: offered again.
    fireEvent.click(box(sheet, 'stock.move'))
    expect(hint(sheet)).toHaveTextContent(permissionLabel('stock.move', 'de'))
    fireEvent.click(box(sheet, 'stock.move'))

    fireEvent.click(saveButton(sheet))
    expect((await saved()).permissionIds).toEqual(['stock.read', 'stock.move'])
  })

  it('WHEN the role is reloaded after a conflict THEN the hint follows the current role', async () => {
    stored = [copy(['stock.move'])]
    serve({
      'PATCH /api/tenant-roles/r-copy': () => {
        throw httpError(409, 'TENANT_ROLE_VERSION_CONFLICT')
      },
    })
    const sheet = await openCopy()
    fireEvent.click(within(sheet).getByRole('button', { name: texts.newInTemplate.add }))
    fireEvent.click(saveButton(sheet))
    await within(sheet).findByText(texts.conflict)

    stored = [copy(['stock.move', 'stock.count'], 2)]
    fireEvent.click(within(sheet).getByRole('button', { name: texts.reload }))
    await waitFor(() => expect(hint(sheet)).toHaveTextContent(permissionLabel('stock.count', 'de')))
    expect(hint(sheet)).not.toHaveTextContent(permissionLabel('stock.move', 'de'))
    expect(box(sheet, 'stock.move')).toBeChecked()
  })

  it('WHEN the role response lacks the new fields THEN there is no hint', async () => {
    const old: Partial<TenantRole> = copy([])
    delete old.newTemplatePermissionIds
    delete old.templateKey
    stored = [old as TenantRole]
    const sheet = await openCopy()
    expect(hint(sheet)).not.toBeInTheDocument()
  })
})
