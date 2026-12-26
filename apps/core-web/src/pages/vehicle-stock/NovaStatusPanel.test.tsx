import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as novaApi from '@/api/vehicle-nova-status'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { openDocumentInNewTab } from '@/lib/open-document'
import { viennaToday } from '@/lib/remaining-days'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { NovaStatusPanel } from './NovaStatusPanel'

const role = vi.hoisted(() => ({ value: 'ADMIN' }))
vi.mock('@/features/actions/use-action-access', async () => {
  const { accessForRole: forRole } = await import('@/access/test-access')
  return { useActionAccess: () => forRole(role.value as Parameters<typeof accessForRole>[0]) }
})
vi.mock('@/api/vehicle-nova-status')
vi.mock('@/lib/open-document', () => ({ openDocumentInNewTab: vi.fn(() => Promise.resolve()) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const nova = deVehicleStock.nova
const record = vi.fn()

const paidEntry = {
  id: 'entry-1',
  status: 'PAID' as const,
  paid_on: viennaToday(),
  amount: '1450.00',
  source: 'PURCHASE' as const,
  reason: null,
  document_filename: 'nova.pdf',
  created_at: new Date().toISOString(),
  created_by_name: 'Erika Muster',
}

function mockStatus(result: { data?: novaApi.VehicleNovaStatus; isError?: boolean }) {
  vi.mocked(novaApi.useVehicleNovaStatus).mockReturnValue(
    { isError: false, ...result } as unknown as ReturnType<typeof novaApi.useVehicleNovaStatus>,
  )
}

const openForm = () => fireEvent.click(screen.getByRole('button', { name: nova.change }))
const saveButton = () => screen.getByRole('button', { name: nova.save })
const chooseStatus = (value: string) =>
  fireEvent.change(screen.getByLabelText(`${nova.statusLabel} *`), { target: { value } })

describe('NovaStatusPanel (AUT-4568)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    role.value = 'ADMIN'
    record.mockResolvedValue({})
    vi.mocked(novaApi.useRecordVehicleNovaStatus).mockReturnValue(
      { mutateAsync: record, isPending: false } as unknown as ReturnType<typeof novaApi.useRecordVehicleNovaStatus>,
    )
  })
  afterEach(cleanup)

  it('WHEN the car is paid from a purchase THEN status, amount, source and history show', () => {
    mockStatus({ data: { status: 'PAID', entries: [paidEntry] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    const current = screen.getByTestId('nova-status-current')
    expect(current).toHaveTextContent(nova.status.PAID)
    expect(current).toHaveTextContent(/1\.450,00/)
    expect(current).toHaveTextContent(nova.sources.PURCHASE)
    expect(screen.getByTestId('nova-history-entry')).toHaveTextContent('Erika Muster')
  })

  it('WHEN a restored status follows a paid one THEN the history shows both entries', () => {
    const restored = { ...paidEntry, id: 'entry-2', status: 'UNKNOWN' as const, paid_on: null, amount: null, source: null, document_filename: null }
    mockStatus({ data: { status: 'UNKNOWN', entries: [restored, paidEntry] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    const rows = screen.getAllByTestId('nova-history-entry')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(nova.status.UNKNOWN)
    expect(rows[1]).toHaveTextContent(nova.status.PAID)
  })

  it('WHEN there is no entry THEN the status is unknown and there is no history', () => {
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    expect(screen.getByTestId('nova-status-current')).toHaveTextContent(nova.status.UNKNOWN)
    expect(screen.queryByText(nova.history)).not.toBeInTheDocument()
  })

  it('WHEN loading fails THEN an error shows', () => {
    mockStatus({ isError: true })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    expect(screen.getByRole('alert')).toHaveTextContent(nova.loadFailed)
  })

  it('WHEN the member may only read THEN there is no change button', () => {
    role.value = 'DEMO'
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    expect(screen.queryByRole('button', { name: nova.change })).not.toBeInTheDocument()
  })

  it('WHEN paid is chosen without a day THEN save is disabled with a reason; with a day it saves', async () => {
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)
    openForm()
    chooseStatus('PAID')

    expect(saveButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(nova.gap.paid)

    const [year, month, day] = viennaToday().split('-')
    fireEvent.change(screen.getByLabelText(nova.paidOn), { target: { value: `${day}.${month}.${year}` } })
    fireEvent.change(screen.getByLabelText(nova.amount), { target: { value: '1450' } })
    await act(async () => fireEvent.click(saveButton()))

    expect(record).toHaveBeenCalledWith({
      values: { status: 'PAID', paid_on: viennaToday(), amount: 1450, source: 'MANUAL' },
      file: null,
    })
    expect(toast.success).toHaveBeenCalledWith(nova.saved)
  })

  it('WHEN exempt is chosen THEN a reason is required and sent', async () => {
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)
    openForm()
    chooseStatus('EXEMPT')

    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(nova.gap.reason)
    fireEvent.change(screen.getByLabelText(`${nova.reason} *`), { target: { value: 'Behindertenfahrzeug' } })
    await act(async () => fireEvent.click(saveButton()))

    expect(record).toHaveBeenCalledWith({ values: { status: 'EXEMPT', reason: 'Behindertenfahrzeug' }, file: null })
  })

  it('WHEN saving fails THEN the error shows and the form stays open', async () => {
    record.mockRejectedValue(new Error('kaputt'))
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)
    openForm()
    chooseStatus('NOT_PAID')
    await act(async () => fireEvent.click(saveButton()))

    expect(toast.error).toHaveBeenCalled()
    expect(saveButton()).toBeInTheDocument()
  })

  it('WHEN a history entry has a document THEN it can be opened', () => {
    mockStatus({ data: { status: 'PAID', entries: [paidEntry] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)

    fireEvent.click(within(screen.getByTestId('nova-history-entry')).getByRole('button', { name: nova.openDocument }))

    expect(openDocumentInNewTab).toHaveBeenCalledWith(expect.any(Function), 'nova.pdf')
  })

  it('WHEN entries have documents THEN Cmd+K opens the newest one', () => {
    const older = { ...paidEntry, id: 'entry-0', document_filename: 'alt.pdf' }
    const newest = { ...paidEntry, id: 'entry-2', document_filename: null }
    mockStatus({ data: { status: 'PAID', entries: [newest, paidEntry, older] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'vehicle_stock', id: 'veh-1' }))

    const items = palette.result.current.filter((item) => item.label === nova.openDocument)
    expect(items).toHaveLength(1)
    act(() => items[0]!.onSelect())

    expect(openDocumentInNewTab).toHaveBeenCalledWith(expect.any(Function), 'nova.pdf')
  })

  it('WHEN no entry has a document THEN Cmd+K offers none', () => {
    mockStatus({ data: { status: 'UNKNOWN', entries: [] } })
    render(<NovaStatusPanel vehicleId="veh-1" />)
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'vehicle_stock', id: 'veh-1' }))

    expect(palette.result.current.map((item) => item.label)).not.toContain(nova.openDocument)
  })
})
