import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as laborApi from '@/api/labor'
import * as standardFeesApi from '@/api/standard-fees'
import * as workshopApi from '@/api/workshop'
import type { ReduceIssuedPartLineInput } from '@/api/workshop-part-lines'
import { workshopKeys } from '@/api/workshop/keys'
import { hasInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { settleLineEntries } from '@/features/workshop/settle-line-entries'
import { addTaskLineConflicts, clearTaskLineConflicts } from '@/lib/task-line-conflicts'
import { deWorkshop } from '@/test/de-workshop'
import { TaskLineItemEditorOnPage } from '@/test/task-line-editor-on-page'
import type { TaskLineItem } from './TaskLineItemEditor'

vi.mock('@/api/workshop')
vi.mock('@/api/labor')
vi.mock('@/api/standard-fees')
vi.mock('@/api/locations', () => ({
  useLocations: () => ({
    data: [{ id: 'bin-1', code: 'A-01', name: 'Regal A', type: 'bin', parent_id: null, is_active: true }],
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('./useOnOrderPartLineRemoval', () => ({
  useOnOrderPartLineRemoval: () => ({
    remove: (_lineId: string, proceed: () => void) => proceed(),
    dialog: { parts: [], wish: 'CANCEL', onWishChange: () => {}, onClose: () => {}, onConfirm: () => {} },
  }),
}))

const texts = deWorkshop.partBlockers
const quantityName = deWorkshop.taskLineEditor.quantityAria.replace('{{name}}', 'Zündkerze')
const plug: TaskLineItem = {
  id: 'p-1',
  type: 'PART',
  itemNo: 'ZK-1',
  description: 'Zündkerze',
  qty: 6,
  unitPrice: 12,
  partExecutionStatus: 'CONSUMED',
}
const issuedPlug: TaskLineItem = { ...plug, consumedQty: 6, stagedQty: 0, onOrderQty: 0, unit: 'pcs' }
const lineRow = () => document.querySelector<HTMLElement>('[data-line-item-id="p-1"]')
/** Read again after each step: the motion mock of the tests rebuilds the field with every render. */
const quantityField = () => screen.getByRole('textbox', { name: quantityName })

interface RenderOptions {
  /** The row on screen. */
  row?: TaskLineItem
  /** The same line in the order of the server. */
  saved?: TaskLineItem
  status?: string
}

function renderEditor({ row = issuedPlug, saved = issuedPlug, status = 'IN_PROGRESS' }: RenderOptions = {}) {
  const onReduceIssued = vi.fn<(input: ReduceIssuedPartLineInput) => Promise<void>>().mockResolvedValue(undefined)
  const onLineItemsChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(workshopKeys.order('wo-1'), { id: 'wo-1', status, tasks: [{ id: 'task-1', lineItems: [saved] }] })

  /** The page: after a return it shows the line as the reloaded order has it. */
  function Page() {
    const [line, setLine] = useState(row)
    return (
      <TaskLineItemEditorOnPage
        workshopOrderId='wo-1'
        taskId='task-1'
        lineItems={[line]}
        readOnly={false}
        onLineItemsChange={onLineItemsChange}
        onReduceIssued={async (input) => {
          await onReduceIssued(input)
          setLine({ ...line, qty: input.quantity, consumedQty: input.quantity })
        }}
      />
    )
  }
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  )
  return { onReduceIssued, onLineItemsChange, field: quantityField() }
}

/** Types the quantity and ends the entry with Enter, as the user does. */
function enterQuantity(field: HTMLElement, value: string) {
  act(() => field.focus())
  fireEvent.change(field, { target: { value } })
  fireEvent.keyDown(field, { key: 'Enter' })
}

describe('TaskLineItemEditor: lower quantity of an issued part (AUT-4827)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(workshopApi.useCatalogSearch).mockReturnValue({ data: { labor: [], parts: [] }, isFetching: false } as never)
    vi.mocked(laborApi.useLaborOperation).mockReturnValue({ data: null, isFetching: false } as never)
    vi.mocked(standardFeesApi.useAvailableStandardFees).mockReturnValue({ data: [] } as never)
    vi.mocked(workshopApi.workshopOrderDetailQueryOptions).mockImplementation(
      (id) => ({ queryKey: workshopKeys.order(id), queryFn: () => new Promise(() => {}), staleTime: Infinity }) as never,
    )
    vi.mocked(workshopApi.useWorkshopOrderCancelPreview).mockReturnValue({
      data: {
        stagedParts: [],
        issuedParts: [
          {
            reservationId: 'res-1',
            lineItemId: 'p-1',
            quantity: 6,
            resolvedLocation: { id: 'bin-1', code: 'A-01', name: 'Regal A' },
            issueSource: 'LEDGER',
          },
        ],
      },
      isError: false,
      isFetchedAfterMount: true,
    } as never)
  })

  afterEach(() => {
    cleanup()
    clearTaskLineConflicts('task-1')
  })

  it('asks one question for 6 to 4, sends one request and goes on at the line', async () => {
    const { onReduceIssued, onLineItemsChange, field } = renderEditor()
    enterQuantity(field, '4')

    const dialog = screen.getByRole('dialog', { name: '2 Stk. zurück ins Lager?' })
    expect(dialog).toHaveTextContent('ZK-1 Zündkerze: Menge 6 Stk. → 4 Stk.')
    expect(onReduceIssued).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: texts.returnDialog.confirmReturn }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onReduceIssued.mock.calls).toEqual([
      [{ lineItemId: 'p-1', quantity: 4, issuedQuantity: 6, returnLocationId: 'bin-1' }],
    ])
    expect(onLineItemsChange).not.toHaveBeenCalled()
    expect(quantityField()).toHaveValue('4')
    await waitFor(() => expect(lineRow()).toHaveFocus())
  })

  it('changes nothing after "Abbrechen"', async () => {
    const { onReduceIssued, onLineItemsChange, field } = renderEditor()
    enterQuantity(field, '4')
    expect(field).toHaveValue('4')

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderDetail.cancel }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(quantityField()).toHaveValue('6')
    expect(onReduceIssued).not.toHaveBeenCalled()
    expect(onLineItemsChange).not.toHaveBeenCalled()
  })

  it('goes back to the line after Enter and Escape, not into the field', async () => {
    const { field } = renderEditor()
    enterQuantity(field, '4')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    await waitFor(() => expect(lineRow()).toHaveFocus())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(quantityField()).toHaveValue('6')
  })

  it('closes after a refusal and shows the quantity of the server again', async () => {
    const { onReduceIssued, field } = renderEditor()
    onReduceIssued.mockRejectedValueOnce(new Error('refused'))
    enterQuantity(field, '4')
    fireEvent.click(screen.getByRole('button', { name: texts.returnDialog.confirmReturn }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(quantityField()).toHaveValue('6')
  })

  it('reads the issued quantity of the server while the row of a running save has none', () => {
    const { onLineItemsChange, field } = renderEditor({ row: { ...plug, unitPrice: 15 } })
    enterQuantity(field, '4')

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(onLineItemsChange).not.toHaveBeenCalled()
  })

  it('returns only what is issued beyond the new quantity', () => {
    const { field } = renderEditor({ saved: { ...issuedPlug, consumedQty: 4 } })
    enterQuantity(field, '3')

    expect(screen.getByRole('dialog', { name: '1 Stk. zurück ins Lager?' })).toHaveTextContent('Menge 4 Stk. → 3 Stk.')
  })

  it.each([
    { name: 'a higher quantity', saved: issuedPlug, value: '7' },
    { name: 'staged parts', saved: { ...issuedPlug, consumedQty: 5, stagedQty: 1 }, value: '4' },
    { name: 'ordered parts', saved: { ...issuedPlug, consumedQty: 5, onOrderQty: 1 }, value: '4' },
    { name: 'a quantity that is not issued yet', saved: { ...issuedPlug, consumedQty: 3 }, value: '4' },
  ])('asks nothing for $name', ({ saved, value }) => {
    const { onLineItemsChange, field } = renderEditor({ saved })
    enterQuantity(field, value)

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onLineItemsChange).toHaveBeenCalledWith([expect.objectContaining({ qty: Number(value) })])
  })

  it('asks too when "Übernehmen" repeats an own entry', () => {
    const { onLineItemsChange } = renderEditor()
    act(() => addTaskLineConflicts('task-1', [{ lineId: 'p-1', field: 'qty', mine: 4 }]))
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.taskLineEditor.conflict.apply }))

    expect(screen.getByRole('dialog', { name: '2 Stk. zurück ins Lager?' })).toBeInTheDocument()
    expect(onLineItemsChange).not.toHaveBeenCalled()
  })

  it('keeps the order from being finished while the question is open', async () => {
    const { field } = renderEditor()
    enterQuantity(field, '4')

    expect(hasInvalidLineField()).toBe(true)
    await expect(settleLineEntries('wo-1')).resolves.toBe(false)

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderDetail.cancel }))
    await waitFor(() => expect(hasInvalidLineField()).toBe(false))
  })

  describe('on a finished order', () => {
    const undoButton = () => screen.queryByRole('button', { name: /Entnahme zurücknehmen/, hidden: true })

    it('offers no undo, because the lower quantity replaces it', () => {
      renderEditor({ status: 'COMPLETED' })
      expect(undoButton()).toBeNull()
    })

    it('still offers the undo while the order is open', () => {
      renderEditor()
      expect(undoButton()).toBeInTheDocument()
    })

    it('names the way for a raised quantity on the line itself', () => {
      const raised = { ...issuedPlug, qty: 8, partExecutionStatus: 'PENDING_PICK', blocksCompletion: true }
      renderEditor({ row: raised, saved: raised, status: 'COMPLETED' })

      expect(screen.getByText(texts.finishedOrderNote)).toBeVisible()
      expect(screen.getByRole('button', { name: texts.finishedOrderLink })).toBeVisible()
      expect(screen.queryByRole('button', { name: texts.pick, hidden: true })).toBeNull()
    })
  })
})
