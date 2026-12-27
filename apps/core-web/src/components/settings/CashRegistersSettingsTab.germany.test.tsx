import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { CashRegistersSettingsTab } from './CashRegistersSettingsTab'

const state = vi.hoisted(() => ({
  query: {} as { data?: unknown; isLoading: boolean },
  report: {} as { data?: unknown; error?: Error },
  setUp: vi.fn(),
  setUpPending: false,
  decommission: vi.fn(),
  role: 'ADMIN' as 'OWNER' | 'ADMIN' | 'ACCOUNTING',
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useAdminSites: () => ({ data: [{ id: 'site-1', name: 'München', legal_entity: { country_iso: 'DE' } }], isLoading: false }),
}))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-1', name: 'München' }], isPending: false }),
}))
vi.mock('@/api/cash-registers', () => ({
  useSiteCashRegisters: () => state.query,
  useCreateCashRegister: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetUpCashRegister: () => ({ mutate: state.setUp, isPending: state.setUpPending }),
  useDecommissionCashRegister: () => ({ mutate: state.decommission, isPending: false }),
  useTseTaxReport: () => state.report,
  useCashRegisterUsers: () => ({ isLoading: false }),
  useSetCashRegisterUsers: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetCashLimits: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/cash-register-exports', () => ({
  useGermanExports: () => ({ data: { files: [], closings: [], failedFiles: [] } }),
  useCreateGermanExport: () => ({ mutate: vi.fn(), isPending: false }),
  useResendClosing: () => ({ mutate: vi.fn(), isPending: false }),
  useDownloadGermanExport: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('sonner', () => ({ toast: { success: state.toastSuccess, error: state.toastError } }))

registerGermanUiForTests()

const t = deSettings.cashRegisters
const REGISTER = {
  id: 'r1',
  name: 'Werkstatt',
  country: 'DE',
  state: 'PENDING_SETUP',
  env: 'TEST',
  serialNumber: 'ACP-1',
  startCheck: null,
  tse: undefined as { serialNumber: string | null; endPending: boolean } | undefined,
}
const REPORT = {
  companyName: 'Beispiel GmbH',
  taxNumber: '143/123/45678',
  vatId: null,
  companyAddress: 'Musterstraße 1, 80331 München',
  siteName: 'München',
  siteAddress: null,
  units: [{ serialNumber: 'TSE-SERIAL', certificationId: 'BSI-1', acquiredAt: '2026-12-01T10:00:00.000Z', endedAt: null }],
  registers: [{ name: 'Werkstatt', serialNumber: 'ACP-1', acquiredAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-02T10:00:00.000Z' }],
}

const answer = (register: Partial<typeof REGISTER> = {}) => {
  state.query = {
    data: { blocker: null, country: 'DE', registers: [{ ...REGISTER, ...register }], limits: { smallExpense: 100, countDifference: 10 } },
    isLoading: false,
  }
}
const show = () =>
  render(
    <MemoryRouter>
      <CashRegistersSettingsTab />
    </MemoryRouter>,
  )
const button = (name: string) => screen.queryByRole('button', { name })

describe('German register setup (AUT-4687)', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
    state.setUpPending = false
    state.report = { data: REPORT }
    state.setUp.mockReset()
    state.decommission.mockReset()
    state.toastError.mockReset()
    state.toastSuccess.mockReset()
    answer()
  })
  afterEach(cleanup)

  it.each(['OWNER', 'ADMIN'] as const)('%s sets up a new register without entering any id', (role) => {
    state.role = role
    state.setUp.mockImplementation((_id, options) => options.onSuccess())
    show()

    fireEvent.click(screen.getByRole('button', { name: t.setUp }))

    expect(state.setUp).toHaveBeenCalledWith('r1', expect.anything())
    expect(state.toastSuccess).toHaveBeenCalledWith(t.setupDone)
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('says that the setup runs and blocks a second start', () => {
    state.setUpPending = true
    show()

    expect(screen.getByRole('button', { name: t.setUp })).toBeDisabled()
    expect(screen.getByText(t.tse.running)).toBeInTheDocument()
  })

  it('offers to go on after an interrupted setup and says why there is no payment', () => {
    answer({ tse: { serialNumber: null, endPending: false } })
    show()

    expect(screen.getByText(t.tse.unfinished)).toBeInTheDocument()
    expect(button(t.tse.continueSetup)).not.toBeNull()
  })

  it('shows the error of a failed setup', () => {
    state.setUp.mockImplementation((_id, options) => options.onError(new Error('TSE nicht erreichbar')))
    show()

    fireEvent.click(screen.getByRole('button', { name: t.setUp }))

    expect(state.toastError).toHaveBeenCalledWith(t.setupFailed)
  })

  it('shows state and TSE serial number of a register that is ready', () => {
    answer({ state: 'ACTIVE', tse: { serialNumber: 'TSE-SERIAL', endPending: false } })
    show()

    expect(screen.getByText(t.state.ACTIVE)).toBeInTheDocument()
    expect(screen.getByText('TSE-SERIAL')).toBeInTheDocument()
    expect(button(t.setUp)).toBeNull()
  })

  it('takes a register out of use after a confirmation', () => {
    answer({ state: 'ACTIVE', tse: { serialNumber: 'TSE-SERIAL', endPending: false } })
    show()

    fireEvent.click(screen.getByRole('button', { name: t.decommission }))
    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText(t.tse.decommissionText)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: t.decommission }))

    expect(state.decommission).toHaveBeenCalledWith('r1', expect.anything())
  })

  it('offers to finish an end of use that the TSE has not completed', () => {
    answer({ state: 'DECOMMISSIONED', tse: { serialNumber: 'TSE-SERIAL', endPending: true } })
    show()

    expect(screen.getByText(t.tse.endPending)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t.tse.continueEnd }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t.tse.continueEnd }))

    expect(state.decommission).toHaveBeenCalledWith('r1', expect.anything())
  })

  it('offers nothing for a register that is completely out of use', () => {
    answer({ state: 'DECOMMISSIONED', tse: { serialNumber: 'TSE-SERIAL', endPending: false } })
    show()

    expect(button(t.decommission)).toBeNull()
    expect(button(t.tse.continueEnd)).toBeNull()
  })

  it('hides setup, end of use and tax office data from accounting', () => {
    state.role = 'ACCOUNTING'
    show()

    expect(button(t.setUp)).toBeNull()
    expect(button(t.decommission)).toBeNull()
    expect(button(t.taxReport.open)).toBeNull()
    expect(button(t.taxExport.open)).not.toBeNull()
  })

  it('reminds of the one-month period only while it runs', () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString()
    state.report = { data: { ...REPORT, units: [], registers: [{ ...REPORT.registers[0], acquiredAt: yesterday, endedAt: null }] } }
    show()
    expect(screen.getByRole('status')).toHaveTextContent(t.taxReport.reminder.replace('{{date}}', '').trim())
    cleanup()

    state.report = { data: { ...REPORT, units: [], registers: [{ ...REPORT.registers[0], acquiredAt: '2020-01-01T10:00:00.000Z', endedAt: null }] } }
    show()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the data for the notification to the tax office', () => {
    show()

    fireEvent.click(screen.getByRole('button', { name: t.taxReport.open }))

    const dialog = within(screen.getByRole('dialog'))
    for (const text of ['Beispiel GmbH', '143/123/45678', 'BSI-1', 'TSE-SERIAL', 'ACP-1', t.taxReport.tseKindValue]) {
      expect(dialog.getByText(text)).toBeInTheDocument()
    }
    expect(dialog.getByText(t.taxReport.ended)).toBeInTheDocument()
  })

  it('says that no TSE is set up yet, or that the data could not be loaded', () => {
    state.report = { data: { ...REPORT, units: [], registers: [] } }
    show()
    fireEvent.click(screen.getByRole('button', { name: t.taxReport.open }))
    expect(screen.getByText(t.taxReport.noTse)).toBeInTheDocument()
    cleanup()

    state.report = { error: new Error('Netzwerkfehler') }
    show()
    fireEvent.click(screen.getByRole('button', { name: t.taxReport.open }))
    expect(screen.getByRole('alert')).toHaveTextContent(t.taxReport.loadFailed)
  })

  it('has every new text in German and English', () => {
    const keys = (value: object) => Object.keys(value).sort()
    expect(keys(enSettings.cashRegisters.tse)).toEqual(keys(t.tse))
    expect(keys(enSettings.cashRegisters.taxReport)).toEqual(keys(t.taxReport))
  })
})
