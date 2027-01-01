import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Access } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import type { BoardCompletedOrder, BoardOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import * as contactApi from '@/api/workshop-customer-contact'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import deCommon from '../../../../../locales/de/common.json'
import { BoardInformCustomer } from './BoardInformCustomer'
import { CustomerContactProvider } from './CustomerContactProvider'
import { OrderCustomerContactHost } from './OrderCustomerContactHost'
import { describeCommunication } from './WorkshopCommunicationTimeline'
import { WorkshopOrderCardMenu } from './WorkshopOrderCardMenu'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
const mutateAsync = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop', async () => ({
  ...(await vi.importActual<typeof import('@/api/workshop')>('@/api/workshop')),
  useUpdateWorkshopOrder: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('@/api/workshop-customer-contact', () => ({
  useWorkshopCustomerContact: vi.fn(),
  recordWorkshopCustomerContact: vi.fn(),
  sendWorkshopCustomerContactEmail: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const useContact = vi.mocked(contactApi.useWorkshopCustomerContact)
const record = vi.mocked(contactApi.recordWorkshopCustomerContact)
const sendEmail = vi.mocked(contactApi.sendWorkshopCustomerContactEmail)

function contactState(state: { data?: Partial<contactApi.WorkshopCustomerContact>; isError?: boolean }) {
  useContact.mockReturnValue({
    data: state.data ? { phone: '+43 660 1234567', email: 'max@example.at', emailKind: 'READY', ...state.data } : undefined,
    isError: state.isError ?? false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof contactApi.useWorkshopCustomerContact>)
}

const finished = (patch: Partial<BoardCompletedOrder> = {}) =>
  ({
    id: 'o1',
    orderNumber: 'WO-1',
    status: 'COMPLETED',
    customer: { id: 'c1', type: 'PRIVATE', firstName: 'Max', lastName: 'Muster' },
    informedAt: null,
    ...patch,
  }) as BoardCompletedOrder

const openOrder = (status = 'IN_PROGRESS') =>
  ({ id: 'o2', orderNumber: 'WO-2', status, pickupPromisedAt: null }) as unknown as BoardOrder

function renderWithApp(ui: React.ReactElement, path = '/') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

const renderCard = (order: BoardCompletedOrder, nowMs = Date.now()) =>
  renderWithApp(
    <CustomerContactProvider>
      <BoardInformCustomer order={order} nowMs={nowMs} />
    </CustomerContactProvider>,
  )

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Kunde informieren' }))

/** A local date-time input value some days from now. */
function inputDaysAhead(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 16)
}

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

beforeEach(() => {
  accessMock.current = accessForRole('ADMIN')
  contactState({ data: {} })
  record.mockResolvedValue()
  sendEmail.mockResolvedValue()
  mutateAsync.mockResolvedValue({})
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('finished board card (AUT-3756)', () => {
  it('says "Nicht informiert" and keeps the phone number off the card', () => {
    renderCard(finished())

    expect(screen.getByTestId('board-informed-o1')).toHaveTextContent('Nicht informiert')
    expect(screen.queryByText(/660/)).not.toBeInTheDocument()
    expect(useContact).not.toHaveBeenCalled()
  })

  it('shows the time the customer was informed', () => {
    const informedAt = new Date()
    renderCard(finished({ informedAt: informedAt.toISOString() }), informedAt.getTime())

    expect(screen.getByTestId('board-informed-o1')).toHaveTextContent(/^Informiert \d{2}:\d{2}$/)
  })

  it('shows nothing for an order without a customer', () => {
    renderCard(finished({ customer: null }))

    expect(screen.queryByTestId('board-informed-o1')).not.toBeInTheDocument()
  })

  it('offers no contact button without the right to notify customers', () => {
    accessMock.current = accessForRole('TECH')
    renderCard(finished())

    expect(screen.queryByRole('button', { name: 'Kunde informieren' })).not.toBeInTheDocument()
  })
})

describe('contact dialog (AUT-3756)', () => {
  it('offers the call, the email and both outcomes, and records "Erreicht"', async () => {
    renderCard(finished())
    openDialog()

    expect(screen.getByRole('link', { name: 'Anrufen: +43 660 1234567' })).toHaveAttribute('href', 'tel:+436601234567')
    expect(screen.getByText('max@example.at')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erreicht' }))

    await waitFor(() => expect(record).toHaveBeenCalledWith('o1', 'REACHED'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('offers the further numbers as call links (AUT-4905)', () => {
    contactState({ data: { further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }] } })
    renderCard(finished())
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))

    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('records "Nicht erreicht"', async () => {
    renderCard(finished())
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Nicht erreicht' }))

    await waitFor(() => expect(record).toHaveBeenCalledWith('o1', 'NOT_REACHED'))
  })

  it('sends the email', async () => {
    renderCard(finished())
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: 'E-Mail senden' }))

    await waitFor(() => expect(sendEmail).toHaveBeenCalledWith('o1'))
  })

  it('offers no email without a confirmed address or consent, and says so without a phone number', () => {
    contactState({ data: { email: null, emailKind: null, phone: null } })
    renderCard(finished())
    openDialog()

    expect(screen.queryByRole('button', { name: /E-Mail/ })).not.toBeInTheDocument()
    expect(screen.getByText('Keine E-Mail: Adresse, Einwilligung oder Firmendaten fehlen')).toBeInTheDocument()
    expect(screen.getByText('Keine Telefonnummer')).toBeInTheDocument()
  })

  it('says when the contact details could not be loaded', () => {
    contactState({ isError: true })
    renderCard(finished())
    openDialog()

    expect(screen.getByRole('alert')).toHaveTextContent('Kontaktdaten konnten nicht geladen werden.')
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeInTheDocument()
  })

  it('stays open when recording fails', async () => {
    record.mockRejectedValue(new Error('boom'))
    renderCard(finished())
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Erreicht' }))

    await waitFor(() => expect(record).toHaveBeenCalled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('report delay (AUT-3756)', () => {
  const renderMenu = (order: BoardOrder) =>
    renderWithApp(
      <CustomerContactProvider>
        <WorkshopOrderCardMenu order={order} />
      </CustomerContactProvider>,
    )
  const openDelay = () => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'Weitere Aktionen zu WO-2' }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Verzögerung melden' }))
  }

  it('saves the new pickup time first and then offers the message', async () => {
    contactState({ data: { emailKind: 'PICKUP_DELAY' } })
    renderMenu(openOrder())
    openDelay()

    const save = screen.getByRole('button', { name: 'Abholzeit speichern' })
    expect(save).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Zeit in der Zukunft wählen')
    fireEvent.change(screen.getByLabelText('Neue Abholzeit'), { target: { value: inputDaysAhead(2) } })
    fireEvent.click(save)

    expect(await screen.findByRole('button', { name: 'Neue Abholzeit mailen' })).toBeInTheDocument()
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o2', expectedPickupPromisedAt: null, pickupPromisedAt: expect.any(String) }),
    )
  })

  it('keeps the form when saving fails', async () => {
    mutateAsync.mockRejectedValue(new Error('stale'))
    renderMenu(openOrder())
    openDelay()
    fireEvent.change(screen.getByLabelText('Neue Abholzeit'), { target: { value: inputDaysAhead(2) } })
    fireEvent.click(screen.getByRole('button', { name: 'Abholzeit speichern' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(screen.getByLabelText('Neue Abholzeit')).toBeInTheDocument()
  })

  it('has no menu on a finished card', () => {
    renderMenu(openOrder('COMPLETED'))

    expect(screen.queryByRole('button', { name: 'Weitere Aktionen zu WO-2' })).not.toBeInTheDocument()
  })

  it('has no menu without the right to change orders', () => {
    accessMock.current = accessForRole('TECH')
    renderMenu(openOrder())

    expect(screen.queryByRole('button', { name: 'Weitere Aktionen zu WO-2' })).not.toBeInTheDocument()
  })
})

describe('order page (AUT-3756)', () => {
  const order = { id: 'o2', order_number: 'WO-2', status: 'IN_PROGRESS', pickup_promised_at: null } as unknown as WorkshopOrder

  it.each([
    ['workOrder.informCustomer', 'Kunde informieren'],
    ['workOrder.reportDelay', 'Verzögerung melden'],
  ])('opens the dialog for ?action=%s', async (action, title) => {
    renderWithApp(<OrderCustomerContactHost order={order} />, `/?action=${action}`)

    expect(await screen.findByRole('dialog', { name: new RegExp(title) })).toHaveTextContent('WO-2')
  })
})

describe('communication timeline entries (AUT-3756)', () => {
  const entry = { id: 'a', channel: 'PHONE', version: null, occurred_at: '2026-10-10T08:05:00.000Z', status: null, decision: null } as const

  it.each([
    [{ ...entry, kind: 'CUSTOMER_REACHED', actor_name: 'Eva' }, 'Kunde telefonisch erreicht (von Eva)'],
    [{ ...entry, kind: 'CUSTOMER_NOT_REACHED', actor_name: null }, 'Kunde telefonisch nicht erreicht'],
    [{ ...entry, kind: 'PICKUP_DELAY_EMAIL', status: 'SENT', actor_name: null }, 'Die neue Abholzeit wurde per E-Mail gesendet'],
  ] as const)('describes %o', (row, text) => {
    expect(describeCommunication(row)).toBe(text)
  })
})
