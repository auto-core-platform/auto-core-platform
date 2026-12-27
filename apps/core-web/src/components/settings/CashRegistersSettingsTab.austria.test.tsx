import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { CashRegistersSettingsTab } from './CashRegistersSettingsTab'

const state = vi.hoisted(() => ({
  query: {} as { data?: unknown; isLoading: boolean },
  receipts: {} as { data?: unknown; isLoading: boolean; error?: Error },
  saveUser: vi.fn(),
  setUp: vi.fn(),
  decommission: vi.fn(),
  markPrinted: vi.fn(),
  role: 'ADMIN' as 'ADMIN' | 'ACCOUNTING',
  download: vi.fn(),
  report: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api/site-admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/site-admin')>()),
  useAdminSites: () => ({ data: [{ id: 'site-1', name: 'Wien', legal_entity: { country_iso: 'AT' } }], isLoading: false }),
}))
vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [{ id: 'site-1', name: 'Wien' }], isPending: false }),
}))
vi.mock('@/api/cash-registers', () => ({
  useSiteCashRegisters: () => state.query,
  useCreateCashRegister: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveFinanzOnlineUser: () => ({ mutateAsync: state.saveUser, isPending: false }),
  useSetUpCashRegister: () => ({ mutate: state.setUp, isPending: false }),
  useDecommissionCashRegister: () => ({ mutate: state.decommission, isPending: false }),
  useRegisterReceipts: () => state.receipts,
  useReportRegisterOutage: () => ({ mutate: state.report, isPending: false }),
  useDownloadRegisterExport: () => ({ mutate: state.download, isPending: false }),
  useMarkReceiptPrinted: () => ({ mutate: state.markPrinted }),
  useCashRegisterUsers: () => ({ isLoading: false }),
  useSetCashRegisterUsers: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetCashLimits: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/components/finance/SettlementReceiptQr', () => ({
  SettlementReceiptQr: ({ data }: { data: string }) => <span data-testid="qr">{data}</span>,
}))
vi.mock('sonner', () => ({ toast: { success: state.toastSuccess, error: state.toastError } }))

registerGermanUiForTests()

const t = deSettings.cashRegisters
const VERIFIED = '2026-12-01T10:00:00.000Z'
const REGISTER = {
  id: 'r1',
  name: 'Werkstatt',
  country: 'AT',
  state: 'PENDING_SETUP',
  env: 'TEST',
  serialNumber: null,
  startCheck: null as string | null,
  duties: undefined as object | undefined,
  outage: undefined as object | undefined,
}
const RECEIPT = {
  id: 'receipt-1',
  type: 'INITIALIZATION',
  companyName: 'Beispiel GmbH',
  registerName: 'Werkstatt',
  registerNumber: 'FAKE-1',
  receiptNumber: '1',
  signedAt: VERIFIED,
  check: 'OK',
  qrCodeData: '_R1-AT1_test',
  printedAt: null as string | null,
}

const answer = (register: Partial<typeof REGISTER> = {}, verifiedAt: string | null = VERIFIED) => {
  state.query = {
    data: {
      blocker: null,
      country: 'AT',
      finanzOnlineVerifiedAt: verifiedAt,
      registers: [{ ...REGISTER, ...register }],
      limits: { smallExpense: 100, countDifference: 10 },
    },
    isLoading: false,
  }
}
const show = () =>
  render(
    <MemoryRouter>
      <CashRegistersSettingsTab />
    </MemoryRouter>,
  )
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name })

describe('CashRegistersSettingsTab, Austria (AUT-4498)', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
    answer()
    state.receipts = { data: [RECEIPT], isLoading: false }
    for (const mock of [state.saveUser, state.setUp, state.decommission, state.markPrinted, state.download, state.report, state.toastError, state.toastSuccess]) {
      mock.mockReset()
    }
    state.saveUser.mockResolvedValue({ verifiedAt: VERIFIED })
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('WHEN no register user is confirmed THEN setup is disabled and says why', () => {
    answer({}, null)
    show()

    expect(screen.getByText(t.finanzOnline.missing)).toBeTruthy()
    expect(button(t.setUp)!.disabled).toBe(true)
    expect(screen.getByText(t.userFirst)).toBeTruthy()
  })

  it('WHEN the register user is entered THEN it is sent once and the dialog forgets it', async () => {
    show()
    fireEvent.click(button(t.finanzOnline.enter)!)
    const send = () => button(t.finanzOnline.send)!

    expect(screen.getByText(t.finanzOnline.invalid.participantId)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(t.finanzOnline.participantId), { target: { value: 'TEILNEHM1' } })
    fireEvent.change(screen.getByLabelText(t.finanzOnline.userId), { target: { value: 'kasse1' } })
    expect(screen.getByText(t.finanzOnline.invalid.pin)).toBeTruthy()
    expect(send().disabled).toBe(true)
    const pin = screen.getByLabelText<HTMLInputElement>(t.finanzOnline.pin)
    expect(pin.type).toBe('password')
    fireEvent.change(pin, { target: { value: 'geheim-pin' } })
    fireEvent.click(send())

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(state.saveUser).toHaveBeenCalledWith({ participantId: 'TEILNEHM1', userId: 'kasse1', pin: 'geheim-pin' })
    fireEvent.click(button(t.finanzOnline.enter)!)
    expect(screen.getByLabelText<HTMLInputElement>(t.finanzOnline.pin).value).toBe('')
  })

  it('WHEN the provider refuses the user THEN the dialog stays with the error', async () => {
    state.saveUser.mockRejectedValue(new Error('abgelehnt'))
    show()
    fireEvent.click(button(t.finanzOnline.enter)!)
    fireEvent.change(screen.getByLabelText(t.finanzOnline.participantId), { target: { value: 'TEILNEHM1' } })
    fireEvent.change(screen.getByLabelText(t.finanzOnline.userId), { target: { value: 'kasse1' } })
    fireEvent.change(screen.getByLabelText(t.finanzOnline.pin), { target: { value: 'geheim-pin' } })
    fireEvent.click(button(t.finanzOnline.send)!)

    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(t.finanzOnline.failed))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('WHEN a register is set up THEN the mutation runs and success is said for an active one', () => {
    state.setUp.mockImplementation((_id, options) => options.onSuccess({ state: 'ACTIVE' }))
    show()
    fireEvent.click(button(t.setUp)!)

    expect(state.setUp).toHaveBeenCalledWith('r1', expect.anything())
    expect(state.toastSuccess).toHaveBeenCalledWith(t.setupDone)
    expect(button(t.receipt.open)).toBeNull()
  })

  it.each([
    ['FAILED', t.startCheck.failed],
    ['PENDING', t.startCheck.pending],
  ])('A9: WHEN the start receipt check is %s THEN the reason is shown and it can be checked again', (check, reason) => {
    answer({ startCheck: check })
    show()

    expect(screen.getByRole('status').textContent).toBe(reason)
    expect(button(t.checkAgain)!.disabled).toBe(false)
    expect(button(t.setUp)).toBeNull()
  })

  it('WHEN the start receipt is printed THEN the sheet holds the check result and the print is recorded', () => {
    answer({ state: 'ACTIVE', startCheck: 'OK', serialNumber: 'FAKE-1' as never })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    show()
    fireEvent.click(button(t.receipt.open)!)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(t.receipt.type.INITIALIZATION)).toBeTruthy()
    expect(within(dialog).getByText(t.receipt.result.OK)).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: t.receipt.print }))

    expect(print).toHaveBeenCalledTimes(1)
    const sheet = screen.getByTestId('register-receipt-print')
    expect(sheet.textContent).toContain('FAKE-1')
    expect(sheet.textContent).toContain(t.receipt.result.OK)
    expect(state.markPrinted).toHaveBeenCalledWith('receipt-1', expect.anything())
  })

  it.each([
    ['there is none', { data: [], isLoading: false }, t.receipt.empty],
    ['loading fails', { isLoading: false, error: new Error('x') }, t.receipt.loadFailed],
  ])('WHEN receipts are opened and %s THEN it is said', (_name, receipts, text) => {
    state.receipts = receipts
    answer({ state: 'ACTIVE', startCheck: 'OK' })
    show()
    fireEvent.click(button(t.receipt.open)!)

    expect(screen.getByRole('dialog').textContent).toContain(text)
  })

  it('WHEN a register is taken out of use THEN it asks first and runs once confirmed', () => {
    answer({ state: 'ACTIVE', startCheck: 'OK' })
    state.decommission.mockImplementation((_id, options) => options.onSuccess())
    show()
    fireEvent.click(button(t.decommission)!)
    expect(state.decommission).not.toHaveBeenCalled()

    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t.decommission }))

    expect(state.decommission).toHaveBeenCalledWith('r1', expect.anything())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('WHEN taking out of use is refused THEN the reason is shown and the question stays', () => {
    answer({ state: 'ACTIVE', startCheck: 'OK' })
    state.decommission.mockImplementation((_id, options) => options.onError(new Error('x')))
    show()
    fireEvent.click(button(t.decommission)!)
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: t.decommission }))

    expect(state.toastError).toHaveBeenCalledWith(t.decommissionFailed)
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })

  it('WHEN a register is out of use THEN only its receipts remain', () => {
    answer({ state: 'DECOMMISSIONED', startCheck: 'OK' })
    show()

    expect(button(t.decommission)).toBeNull()
    expect(button(t.setUp)).toBeNull()
    expect(button(t.receipt.open)).toBeTruthy()
  })

  const inUse = (duties: object) =>
    answer({ state: 'ACTIVE', startCheck: 'OK', serialNumber: 'FAKE-1' as never, duties: {
      annualReceipt: null,
      missingMonths: [],
      receiptFailure: null,
      receiptFailedAt: null,
      exportFailure: null,
      exportFailedAt: null,
      ...duties,
    } })

  it.each([
    ['MISSING', t.duties.annual.MISSING],
    ['PENDING', t.duties.annual.PENDING],
    ['FAILED', t.duties.annual.FAILED],
  ])('WHEN the annual receipt is overdue and %s THEN the owner is warned', (check, text) => {
    inUse({ annualReceipt: { year: 2026, check, overdue: true } })
    show()

    expect(screen.getByRole('alert').textContent).toBe(text.replace('{{year}}', '2026'))
  })

  it('WHEN the annual receipt is not overdue yet THEN there is no warning', () => {
    inUse({ annualReceipt: { year: 2026, check: 'PENDING', overdue: false } })
    show()

    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('A12: WHEN the monthly archive fails and months are missing THEN both are shown', () => {
    inUse({ missingMonths: ['2026-05', '2026-06'], exportFailure: 'PROVIDER', exportFailedAt: VERIFIED, receiptFailure: 'NO_CLOSE', receiptFailedAt: VERIFIED })
    show()

    const warnings = screen.getByRole('alert').textContent
    expect(warnings).toContain('05.2026, 06.2026')
    expect(warnings).toContain(t.duties.reason.PROVIDER)
    expect(warnings).toContain(t.duties.reason.NO_CLOSE)
  })

  it('WHEN a period is exported THEN log and receipt data are asked for with it', () => {
    inUse({})
    show()
    fireEvent.click(button(t.export.open)!)
    fireEvent.change(screen.getByLabelText(t.export.from), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(t.export.to), { target: { value: '31.03.2026' } })

    fireEvent.click(button(t.export.log)!)
    fireEvent.click(button(t.export.receipts)!)

    expect(state.download.mock.calls.map(([query]) => query)).toEqual([
      { from: '2026-01-01', to: '2026-03-31', part: 'log' },
      { from: '2026-01-01', to: '2026-03-31', part: 'receipts' },
    ])
  })

  it.each([
    ['', t.export.missing],
    ['01.01.2000', t.export.order],
  ])('WHEN the end of the period is "%s" THEN both downloads are disabled and say why', (to, reason) => {
    inUse({})
    show()
    fireEvent.click(button(t.export.open)!)
    fireEvent.change(screen.getByLabelText(t.export.to), { target: { value: to } })

    expect(button(t.export.log)!.disabled).toBe(true)
    expect(button(t.export.receipts)!.disabled).toBe(true)
    expect(screen.getByText(reason)).toBeTruthy()
  })

  it('WHEN a download fails THEN it is said', () => {
    state.download.mockImplementation((_query, options) => options.onError(new Error('x')))
    inUse({})
    show()
    fireEvent.click(button(t.export.open)!)
    fireEvent.click(button(t.export.log)!)

    expect(state.toastError).toHaveBeenCalledWith(t.export.failed)
  })

  it.each([
    ['PENDING_SETUP', null],
    ['ACTIVE', VERIFIED],
  ])('WHEN accounting opens a register in state %s THEN it exports and sees no manage action', (stateName, verifiedAt) => {
    state.role = 'ACCOUNTING'
    answer({ state: stateName, startCheck: 'OK', serialNumber: 'FAKE-1' as never }, verifiedAt)
    show()

    expect(button(t.export.open)).toBeTruthy()
    expect(button(t.receipt.open)).toBeTruthy()
    for (const name of [t.createButton, t.finanzOnline.enter, t.setUp, t.checkAgain, t.decommission]) {
      expect(button(name)).toBeNull()
    }
  })

  it('WHEN accounting prints a receipt THEN it prints without recording the print', () => {
    state.role = 'ACCOUNTING'
    answer({ state: 'ACTIVE', startCheck: 'OK' })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    show()
    fireEvent.click(button(t.receipt.open)!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t.receipt.print }))

    expect(print).toHaveBeenCalledTimes(1)
    expect(state.markPrinted).not.toHaveBeenCalled()
  })

  it('has every Austrian text in German and English', () => {
    const keys = (value: object, prefix = ''): string[] =>
      Object.entries(value).flatMap(([key, entry]) =>
        typeof entry === 'string' ? [`${prefix}${key}`] : keys(entry, `${prefix}${key}.`),
      )
    expect(keys(enSettings.cashRegisters).sort()).toEqual(keys(deSettings.cashRegisters).sort())
  })

  const outage = {
    startedAt: VERIFIED,
    endedAt: null as string | null,
    reportDue: true,
    reportedAt: null,
    reportedManually: false,
  }

  it('A8: WHEN an outage is due THEN it is reported, and by hand if the provider does not answer', () => {
    state.report.mockImplementation((time, options) => options.onSuccess({ reported: time !== undefined }))
    answer({ state: 'ACTIVE', serialNumber: 'FAKE-1' as never, outage })
    show()
    expect(screen.getByRole('alert').textContent).toContain(t.outage.due)

    fireEvent.click(button(t.outage.report)!)

    expect(state.report).toHaveBeenLastCalledWith(undefined, expect.anything())
    expect(screen.getByText(/FAKE-1/, { selector: 'p' })).toBeTruthy()
    expect(button(t.outage.save)!.disabled).toBe(true)
    expect(screen.getByText(t.outage.timeMissing)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(t.outage.reportedAt), { target: { value: '2026-12-02T09:30' } })
    fireEvent.click(button(t.outage.save)!)
    expect(state.report).toHaveBeenLastCalledWith(new Date('2026-12-02T09:30').toISOString(), expect.anything())
    expect(state.toastSuccess).toHaveBeenCalledWith(t.outage.saved)
  })

  it('WHEN an outage is younger than 24 hours THEN it is shown without a report', () => {
    answer({ state: 'ACTIVE', outage: { ...outage, reportDue: false } })
    show()

    expect(screen.getByRole('alert').textContent).not.toContain(t.outage.due)
    expect(button(t.outage.report)).toBeNull()
  })

  it('WHEN an outage reported by hand is over THEN its end is asked for, but not from accounting', () => {
    const ended = { ...outage, endedAt: VERIFIED, reportDue: false, reportedManually: true }
    answer({ state: 'ACTIVE', outage: ended })
    show()
    expect(button(t.outage.save)).toBeTruthy()

    cleanup()
    state.role = 'ACCOUNTING'
    show()
    expect(button(t.outage.save)).toBeNull()
  })
})
