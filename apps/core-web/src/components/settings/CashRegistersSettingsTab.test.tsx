import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { CashRegistersSettingsTab } from './CashRegistersSettingsTab'

const state = vi.hoisted(() => ({
  sites: [] as unknown[],
  query: {} as { data?: unknown; isLoading: boolean; error?: Error },
  create: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useAdminSites: () => ({ data: state.sites, isLoading: false }),
}))
vi.mock('@/api/cash-registers', () => ({
  useSiteCashRegisters: () => state.query,
  useCreateCashRegister: () => ({ mutateAsync: state.create, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.toastError } }))

registerGermanUiForTests()

const t = deSettings.cashRegisters
const SITE = { id: 'site-1', name: 'München', legal_entity: { country_iso: 'DE' } }
const REGISTER = { id: 'r1', name: 'Werkstatt', state: 'PENDING_SETUP', env: 'TEST', serialNumber: 'ACP-1' }

const answer = (registers: unknown[], blocker: 'COUNTRY' | 'MODE' | null = null) => {
  state.query = { data: { registers, blocker }, isLoading: false }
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
    answer([])
    state.create.mockReset().mockResolvedValue(REGISTER)
    state.toastError.mockReset()
  })
  afterEach(cleanup)

  it('shows name, state, environment and serial number of each register', () => {
    answer([REGISTER])
    show()

    expect(screen.getByRole('listitem').textContent).toBe(
      `Werkstatt${t.state.PENDING_SETUP}${t.env.TEST}${t.serial} ACP-1`,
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
    state.sites = []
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
