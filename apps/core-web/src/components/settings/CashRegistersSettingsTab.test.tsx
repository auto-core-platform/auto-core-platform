import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { CashRegistersSettingsTab } from './CashRegistersSettingsTab'

const state = vi.hoisted(() => ({
  sites: [] as unknown[],
  ownSites: [] as unknown[],
  useAdminSites: vi.fn(),
  query: {} as { data?: unknown; isLoading: boolean; error?: Error },
  create: vi.fn(),
  role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING',
  users: {} as { data?: unknown; isLoading: boolean; error?: Error },
  setUsers: vi.fn(),
  setLimits: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useAdminSites: state.useAdminSites,
}))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: state.ownSites, isPending: false }),
}))
vi.mock('@/api/cash-registers', () => ({
  useSiteCashRegisters: () => state.query,
  useCreateCashRegister: () => ({ mutateAsync: state.create, isPending: false }),
  useSetUpCashRegister: () => ({ mutate: vi.fn(), isPending: false }),
  useDecommissionCashRegister: () => ({ mutate: vi.fn(), isPending: false }),
  useTseTaxReport: () => ({}),
  useCashRegisterUsers: () => state.users,
  useSetCashRegisterUsers: () => ({ mutateAsync: state.setUsers, isPending: false }),
  useSetCashLimits: () => ({ mutateAsync: state.setLimits, isPending: false }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.toastError } }))

registerGermanUiForTests()

const t = deSettings.cashRegisters
const SITE = { id: 'site-1', name: 'München', legal_entity: { country_iso: 'DE' } }
const REGISTER = { id: 'r1', name: 'Werkstatt', state: 'PENDING_SETUP', env: 'TEST', serialNumber: 'ACP-1' }

const answer = (registers: unknown[], blocker: 'COUNTRY' | 'MODE' | null = null) => {
  state.query = { data: { registers, blocker, limits: { smallExpense: 100, countDifference: 10 } }, isLoading: false }
}
const show = () =>
  render(
    <MemoryRouter>
      <CashRegistersSettingsTab />
    </MemoryRouter>,
  )
const createButton = () => screen.queryByRole('button', { name: t.createButton })

describe('CashRegistersSettingsTab (AUT-4488)', () => {
  beforeEach(() => {
    state.sites = [SITE]
    state.ownSites = [SITE]
    state.useAdminSites.mockReset().mockImplementation(() => ({ data: state.sites, isLoading: false }))
    answer([])
    state.create.mockReset().mockResolvedValue(REGISTER)
    state.role = 'ADMIN'
    state.users = {
      isLoading: false,
      data: { userIds: ['u1'], candidates: [{ id: 'u1', name: 'Anna Berger' }, { id: 'u2', name: 'Ben Huber' }], ineligible: [] },
    }
    state.setUsers.mockReset().mockResolvedValue({})
    state.setLimits.mockReset().mockResolvedValue({})
    state.toastError.mockReset()
  })
  afterEach(cleanup)

  it('shows name, state, environment and serial number of each register', () => {
    answer([REGISTER])
    show()

    expect(screen.getByRole('listitem').textContent).toBe(
      `Werkstatt${t.state.PENDING_SETUP}${t.env.TEST}${t.serial} ACP-1${t.users.button}${t.setUp}${t.decommission}`,
    )
  })

  it('says that there is no register yet and offers to create one', () => {
    show()

    expect(screen.getByText(t.empty).textContent).toBe(t.empty)
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    expect(createButton()?.getAttribute('aria-haspopup')).toBe('dialog')
  })

  it('offers no register for an Austrian site', () => {
    answer([], 'COUNTRY')
    show()

    expect(screen.getByText(t.blockedCountry)).toBeTruthy()
    expect(createButton()).toBeNull()
  })

  it('links to the legal entities while the fiscal mode is not ACP with TSE', () => {
    answer([], 'MODE')
    show()

    expect(screen.getByRole('link', { name: t.openLegalEntities }).getAttribute('href')).toBe('/settings/legal-entities')
    expect(createButton()).toBeNull()
  })

  it('shows why the registers could not be loaded', () => {
    state.query = { isLoading: false, error: new Error('Serverfehler') }
    show()

    expect(screen.getByRole('alert').textContent).toBe(t.loadFailed)
  })

  it('says that there is no site', () => {
    state.ownSites = []
    show()

    expect(screen.getByText(t.noSites).textContent).toBe(t.noSites)
    expect(createButton()).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('asks for a name and creates the register with it trimmed', async () => {
    show()
    fireEvent.click(createButton()!)
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: t.create })

    expect(submit.disabled).toBe(true)
    expect(screen.getByText(t.nameRequired)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(t.name), { target: { value: '  Werkstatt  ' } })
    expect(screen.queryByText(t.nameRequired)).toBeNull()
    fireEvent.click(submit)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.create).toHaveBeenCalledWith('Werkstatt')
  })

  it('keeps the dialog open and shows the error when creating fails', async () => {
    state.create.mockRejectedValue(new Error('Name vergeben'))
    show()
    fireEvent.click(createButton()!)
    fireEvent.change(screen.getByLabelText(t.name), { target: { value: 'Werkstatt' } })
    fireEvent.click(screen.getByRole('button', { name: t.create }))

    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(t.createFailed))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('cash limits and register users (AUT-4575)', () => {
  beforeEach(() => {
    state.sites = [SITE]
    state.role = 'ADMIN'
    answer([REGISTER])
    state.users = {
      isLoading: false,
      data: { userIds: ['u1'], candidates: [{ id: 'u1', name: 'Anna Berger' }, { id: 'u2', name: 'Ben Huber' }], ineligible: [] },
    }
    state.setUsers.mockReset().mockResolvedValue({})
    state.setLimits.mockReset().mockResolvedValue({})
    state.toastError.mockReset()
  })
  afterEach(cleanup)

  const usersButton = () => screen.queryByRole('button', { name: `${t.users.button}: Werkstatt` })
  const limitsButton = () => screen.queryByRole('button', { name: t.limits.edit })

  it('shows the company limits and lets an admin change them', async () => {
    show()
    expect(screen.getByText(/100,00/)).toBeTruthy()
    expect(screen.getByText(/10,00/)).toBeTruthy()

    fireEvent.click(limitsButton()!)
    fireEvent.change(screen.getByLabelText(`${t.limits.smallExpense}`, { exact: false }), { target: { value: '150,50' } })
    fireEvent.click(screen.getByRole('button', { name: t.limits.save }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.setLimits).toHaveBeenCalledWith({ smallExpense: 150.5, privateOwner: false, countDifference: 10 })
  })

  it('says why the limits cannot be saved', () => {
    show()
    fireEvent.click(limitsButton()!)
    fireEvent.change(screen.getByLabelText(t.limits.countDifference, { exact: false }), { target: { value: '' } })

    expect(screen.getByRole<HTMLButtonElement>('button', { name: t.limits.save }).disabled).toBe(true)
    expect(screen.getByText(t.limits.invalid)).toBeTruthy()
  })

  it('keeps the limits dialog open and shows the error when saving fails', async () => {
    state.setLimits.mockRejectedValue(new Error('Serverfehler'))
    show()
    fireEvent.click(limitsButton()!)
    fireEvent.click(screen.getByRole('button', { name: t.limits.save }))

    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(t.limits.saveFailed))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('saves who may use a register', async () => {
    show()
    fireEvent.click(usersButton()!)
    expect(screen.queryByText(t.users.allHint)).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ben Huber' }))
    fireEvent.click(screen.getByRole('button', { name: t.users.save }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.setUsers).toHaveBeenCalledWith(['u1', 'u2'])
  })

  const onlyIneligible = () => {
    state.users = {
      isLoading: false,
      data: { userIds: ['gone'], candidates: [{ id: 'u2', name: 'Ben Huber' }], ineligible: [{ id: 'gone', name: 'Carla Maier' }] },
    }
    show()
    fireEvent.click(usersButton()!)
  }
  const carla = () => screen.getByRole('checkbox', { name: `Carla Maier ${t.users.ineligible}` })
  const saveUsers = () => screen.getByRole<HTMLButtonElement>('button', { name: t.users.save })

  it('keeps a listed user who is no longer eligible, and does not call the register open', async () => {
    onlyIneligible()

    expect(carla().getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText(t.users.allHint)).toBeNull()
    fireEvent.click(saveUsers())

    await waitFor(() => expect(state.setUsers).toHaveBeenCalledWith(['gone']))
  })

  it('opens a restricted register to everyone only after an explicit choice', async () => {
    onlyIneligible()
    fireEvent.click(carla())

    expect(saveUsers().disabled).toBe(true)
    expect(screen.getByText(t.users.openToAllRequired)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: t.users.openToAll }))
    fireEvent.click(saveUsers())

    await waitFor(() => expect(state.setUsers).toHaveBeenCalledWith([]))
  })

  it('says that an empty list admits everyone', () => {
    state.users = { isLoading: false, data: { userIds: [], candidates: [{ id: 'u2', name: 'Ben Huber' }], ineligible: [] } }
    show()
    fireEvent.click(usersButton()!)

    expect(screen.getByText(t.users.allHint)).toBeTruthy()
    expect(saveUsers().disabled).toBe(false)
  })

  it('says when no user can be chosen', () => {
    state.users = { isLoading: false, data: { userIds: [], candidates: [], ineligible: [] } }
    show()
    fireEvent.click(usersButton()!)

    expect(screen.getByRole('dialog').textContent).toContain(t.users.none)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('shows why the users could not be loaded', () => {
    state.users = { isLoading: false, error: new Error('Serverfehler') }
    show()
    fireEvent.click(usersButton()!)

    expect(screen.getByRole('alert').textContent).toBe(t.users.loadFailed)
  })

  it('shows accounting the limits without any way to change limits or users', () => {
    state.role = 'ACCOUNTING'
    show()

    expect(screen.getByText(/100,00/)).toBeTruthy()
    expect(limitsButton()).toBeNull()
    expect(usersButton()).toBeNull()
  })

  it.each([
    ['ADMIN', true],
    ['ACCOUNTING', false],
  ] as const)('offers %s only the own sites (AUT-4822, AUT-4932)', (role, readsAdminList) => {
    const wien = { id: 'site-2', name: 'Wien', legal_entity: { country_iso: 'AT' } }
    state.role = role
    state.sites = [SITE, wien]
    state.ownSites = [wien]
    show()
    fireEvent.keyDown(screen.getByRole('combobox', { name: t.site }), { key: 'ArrowDown' })

    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Wien'])
    expect(state.useAdminSites).toHaveBeenLastCalledWith(false, { enabled: readsAdminList })
  })

  it('opens the German site first, also when it is not the first own site', () => {
    const wien = { id: 'site-2', name: 'Wien' }
    state.sites = [{ ...wien, legal_entity: { country_iso: 'AT' } }, SITE]
    state.ownSites = [wien, { id: SITE.id, name: SITE.name }]
    show()

    expect(screen.getByRole('combobox', { name: t.site }).textContent).toBe('München')
  })
})
