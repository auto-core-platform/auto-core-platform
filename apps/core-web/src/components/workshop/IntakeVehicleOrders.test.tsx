import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { MemoryRouter } from 'react-router-dom'
import * as workshopApi from '@/api/workshop'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { IntakeVehicleOrders } from './IntakeVehicleOrders'

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = deWorkshop.orderIntake.vehicleOrders
const createTask = vi.fn()
const refetch = vi.fn()
const onOpenOrder = vi.fn()

const order = (over: Partial<workshopApi.VehicleOpenOrder> = {}): workshopApi.VehicleOpenOrder => ({
  id: 'wo-89',
  orderNumber: 'WO-2026-0089',
  status: 'INTAKE',
  siteName: 'Graz',
  activeSite: true,
  ...over,
})

function mockOrders(orders: workshopApi.VehicleOpenOrder[], isError = false) {
  vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({ data: isError ? undefined : { orders }, isError, refetch } as never)
}

function renderNotice(problem = '', allowAddTask = true) {
  return render(
    <IntakeVehicleOrders vehicleId="vehicle-1" problem={problem} allowAddTask={allowAddTask} askedAppointment={{ id: 'appointment-1' }} onOpenOrder={onOpenOrder} />,
    { wrapper: MemoryRouter },
  )
}

describe('IntakeVehicleOrders (AUT-4029)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await i18n.changeLanguage('de')
    createTask.mockResolvedValue({ id: 'task-1' })
    vi.mocked(workshopApi.useCreateWorkshopTask).mockReturnValue({ mutateAsync: createTask, isPending: false } as never)
  })
  afterEach(cleanup)

  it('WHEN the vehicle has an open order THEN it is named with status and can be opened', () => {
    mockOrders([order()])
    renderNotice()
    expect(screen.getByText('Offener Auftrag WO-2026-0089 (Annahme)')).toBeTruthy()
    fireEvent.click(screen.getByRole('link', { name: texts.view }))
    expect(onOpenOrder).toHaveBeenCalledWith('wo-89')
  })

  it('WHEN the problem is typed THEN it is added as a task of the open order', async () => {
    mockOrders([order()])
    renderNotice('  Bremsen quietschen ')
    fireEvent.click(screen.getByRole('button', { name: texts.addTask }))
    await waitFor(() => expect(onOpenOrder).toHaveBeenCalledWith('wo-89'))
    expect(createTask).toHaveBeenCalledWith({ orderId: 'wo-89', title: 'Bremsen quietschen' })
    expect(toast.success).toHaveBeenCalledWith('Aufgabe zu WO-2026-0089 hinzugefügt')
  })

  it('WHEN nothing is typed THEN adding a task is disabled with its reason', () => {
    mockOrders([order()])
    renderNotice('   ')
    expect((screen.getByRole('button', { name: texts.addTask }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(texts.addTaskReason)
  })

  it('WHEN adding the task fails THEN the error is shown and the dialog stays', async () => {
    mockOrders([order()])
    createTask.mockRejectedValue(new Error('no'))
    renderNotice('Bremsen')
    fireEvent.click(screen.getByRole('button', { name: texts.addTask }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(texts.taskFailed))
    expect(onOpenOrder).not.toHaveBeenCalled()
  })

  it('WHEN an order is completed and not invoiced THEN a hint names it without a task action', () => {
    mockOrders([order({ status: 'COMPLETED' })])
    renderNotice('Bremsen')
    expect(screen.getByText('Fertig, nicht verrechnet: WO-2026-0089')).toBeTruthy()
    expect(screen.queryByRole('button', { name: texts.addTask })).toBeNull()
  })

  it('WHEN orders are open or unbilled at another site THEN the hint names that site', () => {
    mockOrders([
      order({ id: 'a', orderNumber: 'WO-1', activeSite: false, siteName: 'Wien', status: 'SCHEDULED' }),
      order({ id: 'b', orderNumber: 'WO-2', activeSite: false, siteName: 'Wien', status: 'COMPLETED' }),
    ])
    renderNotice('Bremsen')
    expect(screen.getByText(/^Offen in Wien: WO-1 \(/)).toBeTruthy()
    expect(screen.getByText('In Wien nicht verrechnet: WO-2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: texts.addTask })).toBeNull()
  })

  it('WHEN the appointment the dialog asks about is the only order THEN nothing is repeated here', () => {
    mockOrders([order({ id: 'appointment-1', status: 'SCHEDULED' })])
    renderNotice()
    expect(screen.queryByTestId('intake-vehicle-orders')).toBeNull()
  })

  it('WHEN the car has a second appointment THEN that one is named', () => {
    mockOrders([order({ id: 'appointment-1', orderNumber: 'WO-1', status: 'SCHEDULED' }), order({ id: 'b', orderNumber: 'WO-2', status: 'SCHEDULED' })])
    renderNotice()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('listitem').textContent).toContain('WO-2')
  })

  it('WHEN a refresh fails after the list was loaded THEN the list stays', () => {
    vi.mocked(workshopApi.useVehicleOpenOrders).mockReturnValue({ data: { orders: [order()] }, isError: true, refetch } as never)
    renderNotice()
    expect(screen.getByRole('listitem').textContent).toContain('WO-2026-0089')
    expect(screen.queryByText(texts.checkFailed)).toBeNull()
  })

  it('WHEN the vehicle has no order THEN nothing is shown', () => {
    mockOrders([])
    const { container } = renderNotice()
    expect(container.textContent).toBe('')
  })

  it('WHEN the check fails THEN a short line offers a retry', () => {
    mockOrders([], true)
    renderNotice()
    expect(screen.getByText(texts.checkFailed)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('WHEN the UI is English THEN the texts are English', async () => {
    await i18n.changeLanguage('en')
    await Promise.all([ensureNamespaceLoaded('workshop'), ensureNamespaceLoaded('enums')])
    mockOrders([order()])
    renderNotice()
    expect(screen.getByRole('listitem').textContent).toContain('Open order WO-2026-0089 (Check-in)')
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Describe the problem first')
  })
})
