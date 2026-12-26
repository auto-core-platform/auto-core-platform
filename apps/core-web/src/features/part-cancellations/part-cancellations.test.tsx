import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OnOrderPart, PartCancellationEntry } from '@/api/part-cancellations'
import { OnOrderNotice } from './OnOrderNotice'
import { PartCancellationSection } from './PartCancellationSection'
import { useOnOrderLineGuard } from './use-on-order-line-guard'

const api = vi.hoisted(() => ({
  list: { data: [] as unknown[], isError: false },
  onOrder: { data: [] as unknown[], isError: false },
  preview: { data: undefined as unknown, isError: false, isLoading: false },
  shortages: { data: [] as unknown[], isError: false },
  wish: vi.fn(),
  decide: vi.fn(),
  request: vi.fn(),
  answer: vi.fn(),
  close: vi.fn(),
  allowed: true,
}))

vi.mock('@/api/part-cancellations', () => ({
  usePartCancellations: () => api.list,
  useOnOrderParts: () => api.onOrder,
  useCancellationPreview: () => api.preview,
  useRecordCancelWish: () => ({ mutate: api.wish }),
  useDecidePartCancellation: () => ({ mutate: api.decide, isPending: false }),
  useRequestPartCancellation: () => ({ mutate: api.request, isPending: false }),
  useAnswerPartCancellation: () => ({ mutate: api.answer, isPending: false }),
  useClosePartCancellation: () => ({ mutate: api.close, isPending: false }),
}))
vi.mock('@/api/parts-requisitions', () => ({ usePartsShortages: () => api.shortages }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', async (load) => ({
  ...(await load<typeof import('@/access/access')>()),
  can: () => api.allowed,
  canAny: () => api.allowed,
}))
vi.mock('@/features/actions/use-current-record-actions', () => ({ usePublishPageActions: () => undefined }))
vi.mock('@/lib/inventory-unit', () => ({ useQuantityWithUnit: () => (quantity: number) => `${quantity} Stk` }))

const entry = (overrides: Partial<PartCancellationEntry> = {}): PartCancellationEntry => ({
  purchaseOrderItemId: 'item-1',
  purchaseOrderId: 'po-1',
  purchaseOrderNumber: 'PO-2026-0001',
  supplierName: 'Kupplung GmbH',
  partLabel: 'KU-1 · Kupplungssatz',
  quantity: '1',
  unit: 'PCS',
  catalogItemId: 'cat-1',
  orderSent: true,
  expectedDate: null,
  sourceType: 'WORKSHOP',
  sourceId: 'wo-1',
  sourceNumber: 'WO-7',
  wish: 'CANCEL',
  state: 'OPEN',
  method: null,
  contactName: null,
  costAmount: null,
  costNote: null,
  ...overrides,
})

const onOrderPart: OnOrderPart = {
  purchaseOrderItemId: 'item-1',
  lineId: 'line-1',
  partLabel: 'KU-1 · Kupplungssatz',
  supplierName: 'Kupplung GmbH',
  state: 'ORDERED',
  expectedDate: '2026-03-05',
  quantity: '1',
  unit: 'PCS',
}

const renderSection = () =>
  render(
    <MemoryRouter>
      <PartCancellationSection />
    </MemoryRouter>,
  )
const button = (name: RegExp) => screen.getByRole('button', { name })

beforeEach(() => {
  vi.clearAllMocks()
  api.list = { data: [], isError: false }
  api.onOrder = { data: [], isError: false }
  api.preview = { data: undefined, isError: false, isLoading: false }
  api.shortages = { data: [], isError: false }
  api.allowed = true
})

describe('parts department list (AUT-4593)', () => {
  it('shows nothing when there is nothing to cancel', () => {
    const { container } = renderSection()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows nothing without the purchasing permission', () => {
    api.allowed = false
    api.list = { data: [entry()], isError: false }
    const { container } = renderSection()
    expect(container).toBeEmptyDOMElement()
  })

  it('says when the list cannot be loaded', () => {
    api.list = { data: [], isError: true }
    renderSection()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('offers cancel, keep, other job and return for a sent part', () => {
    api.list = { data: [entry()], isError: false }
    renderSection()
    expect(screen.getByText('KU-1 · Kupplungssatz')).toBeInTheDocument()
    for (const name of [/abbestellen|partCancel\.request$/i, /keepStock|Lagerware/i, /reassign|Anderer/i, /return|retour/i]) {
      expect(button(name)).toBeEnabled()
    }
    fireEvent.click(button(/keepStock|Lagerware/i))
    expect(api.decide).toHaveBeenCalledWith({ id: 'item-1', decision: 'KEEP_STOCK' }, expect.anything())
  })

  it('removes a draft line without a request', () => {
    api.list = { data: [entry({ orderSent: false })], isError: false }
    renderSection()
    fireEvent.click(button(/partCancel\.remove$|Entfernen/i))
    expect(api.decide).toHaveBeenCalledWith({ id: 'item-1', decision: 'CANCEL' }, expect.anything())
  })

  it('offers a request per sent line on the order page', () => {
    api.list = { data: [entry({ state: 'NONE', wish: null })], isError: false }
    render(
      <MemoryRouter>
        <PartCancellationSection purchaseOrderId="po-1" />
      </MemoryRouter>,
    )
    expect(button(/abbestellen|partCancel\.request$/i)).toBeEnabled()
    expect(screen.queryByRole('button', { name: /keepStock|Lagerware/i })).not.toBeInTheDocument()
  })

  it('asks for a phone contact before the request can be saved', () => {
    api.list = { data: [entry()], isError: false }
    api.preview = {
      data: { suggestedMethod: 'PHONE', recipientEmail: null, phone: '+43 1 234', text: 'Bitte stornieren' },
      isError: false,
      isLoading: false,
    }
    renderSection()
    fireEvent.click(button(/abbestellen|partCancel\.request$/i))
    const dialog = within(screen.getByRole('dialog'))
    const send = dialog.getByRole('button', { name: /angefragt|partCancel\.send/i })
    expect(send).toBeDisabled()
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Herr Huber' } })
    expect(send).toBeEnabled()
    fireEvent.click(send)
    expect(api.request).toHaveBeenCalledWith(
      { purchaseOrderItemIds: ['item-1'], method: 'PHONE', contactName: 'Herr Huber' },
      expect.anything(),
    )
  })

  it('shows the text to copy for a portal', () => {
    api.list = { data: [entry()], isError: false }
    api.preview = {
      data: { suggestedMethod: 'TEXT', recipientEmail: null, phone: null, text: 'Bitte stornieren' },
      isError: false,
      isLoading: false,
    }
    renderSection()
    fireEvent.click(button(/abbestellen|partCancel\.request$/i))
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Bitte stornieren')
  })

  it('records the answer of the supplier with a cost note', () => {
    api.list = { data: [entry({ state: 'REQUESTED' })], isError: false }
    renderSection()
    fireEvent.click(button(/partCancel\.confirmed|Bestätigt/i))
    const dialog = within(screen.getByRole('dialog'))
    const [cost, note] = dialog.getAllByRole('textbox')
    fireEvent.change(cost, { target: { value: 'abc' } })
    expect(dialog.getByRole('button', { name: /speichern|partCancel\.save$/i })).toBeDisabled()
    fireEvent.change(cost, { target: { value: '12,50' } })
    fireEvent.change(note, { target: { value: 'Rücknahmegebühr' } })
    fireEvent.click(dialog.getByRole('button', { name: /speichern|partCancel\.save$/i }))
    expect(api.answer).toHaveBeenCalledWith(
      { id: 'item-1', answer: 'CONFIRMED', costAmount: 12.5, costNote: 'Rücknahmegebühr' },
      expect.anything(),
    )
  })

  it.each(['ARRIVED', 'REJECTED', 'RETURN'] as const)('closes a %s entry', (state) => {
    api.list = { data: [entry({ state })], isError: false }
    renderSection()
    fireEvent.click(button(/erledigt|partCancel\.done/i))
    expect(api.close).toHaveBeenCalledWith('item-1', expect.anything())
  })

  it('moves the part to a waiting job that misses the whole quantity', () => {
    api.list = { data: [entry({ quantity: '2' })], isError: false }
    api.shortages = {
      data: [
        { workshopTaskLineItemId: 'small', catalogItemId: 'cat-1', shortageQuantity: '1', workshopOrderNumber: 'WO-1', plate: null },
        { workshopTaskLineItemId: 'fits', catalogItemId: 'cat-1', shortageQuantity: '2', workshopOrderNumber: 'WO-2', plate: 'W 1 AB' },
      ],
      isError: false,
    }
    renderSection()
    fireEvent.click(button(/reassign|Anderer/i))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.queryByText(/WO-1/)).not.toBeInTheDocument()
    fireEvent.click(dialog.getByRole('radio', { name: /WO-2/ }))
    fireEvent.click(dialog.getByRole('button', { name: /reassign|Anderer/i }))
    expect(api.decide).toHaveBeenCalledWith(
      { id: 'item-1', decision: 'REASSIGN', workshopTaskLineItemId: 'fits' },
      expect.anything(),
    )
  })

  it('says when no job waits for the part', () => {
    api.list = { data: [entry()], isError: false }
    renderSection()
    fireEvent.click(button(/reassign|Anderer/i))
    expect(within(screen.getByRole('dialog')).getByText(/noWaitingJob|Kein wartender/i)).toBeInTheDocument()
  })
})

describe('parts on order before a cancellation (AUT-4593)', () => {
  it('lists supplier, state and date and stores the wish', async () => {
    api.onOrder = { data: [onOrderPart], isError: false }
    render(<OnOrderNotice workshopOrderId="wo-1" />)
    expect(screen.getByText(/Kupplung GmbH/)).toHaveTextContent('05.03.2026')
    fireEvent.click(screen.getByRole('radio', { name: /wish\.CANCEL|abbestellen/i }))
    await waitFor(() =>
      expect(api.wish).toHaveBeenCalledWith({ purchaseOrderItemIds: ['item-1'], wish: 'CANCEL' }, expect.anything()),
    )
  })

  it('renders nothing without a part on order', () => {
    const { container } = render(<OnOrderNotice workshopOrderId="wo-1" />)
    expect(container).toBeEmptyDOMElement()
  })
})

function Lines({ remove }: { remove: (id: string) => void }) {
  const { guard, dialog } = useOnOrderLineGuard({ workshopOrderId: 'wo-1' })
  return (
    <>
      <button onClick={() => guard('line-1', () => remove('line-1'))}>ordered</button>
      <button onClick={() => guard('line-2', () => remove('line-2'))}>plain</button>
      {dialog}
    </>
  )
}

describe('removing a part line (AUT-4593)', () => {
  it('removes a line without an order at once and asks first for an ordered one', () => {
    api.onOrder = { data: [onOrderPart], isError: false }
    const remove = vi.fn()
    render(<Lines remove={remove} />)

    fireEvent.click(screen.getByText('plain'))
    expect(remove).toHaveBeenCalledWith('line-2')

    fireEvent.click(screen.getByText('ordered'))
    expect(remove).toHaveBeenCalledTimes(1)
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/Kupplung GmbH/)).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: /removeLine$|Position entfernen/i }))
    expect(remove).toHaveBeenLastCalledWith('line-1')
  })
})
