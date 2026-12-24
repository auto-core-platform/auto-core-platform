import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { workshopKeys } from '@/api/workshop'
import * as partLinesApi from '@/api/workshop-part-lines'
import { StagedLineRemoveDialog } from '@/components/workshop/StagedLineRemoveDialog'
import { changeUiLanguage, initI18n, i18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { ReturnStagedLineDialog } from './ReturnStagedLineDialog'
import { UndoIssueBinDialog } from './UndoIssueBinDialog'

vi.mock('@/api/workshop-part-lines')
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [] }) }))
vi.mock('@/components/inventory/BinPicker', () => ({ BinPicker: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = deWorkshop.partBlockers.returnDialog
const line = {
  id: 'line-1',
  type: 'PART' as const,
  itemNo: 'BP-1',
  description: 'Bremsbelag',
  qty: 2,
  stagedQty: 2,
  unitPrice: 10,
  returnLocationId: 'bin-1',
}

function orderWithStaged(stagedQty: number) {
  return { id: 'order-1', tasks: [{ id: 'task-1', lineItems: [{ ...line, stagedQty }] }] }
}

describe('return staged dialogs (AUT-3125)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
  })

  afterEach(cleanup)

  it('stays open after a refused return and shows the refreshed maximum', async () => {
    const queryClient = new QueryClient()
    const key = workshopKeys.order('order-1')
    queryClient.setQueryData(key, orderWithStaged(2))
    const mutateAsync = vi.fn(async () => {
      queryClient.setQueryData(key, orderWithStaged(1))
      throw new Error('refused')
    })
    vi.mocked(partLinesApi.useReturnStagedWorkshopPartLine).mockReturnValue({ mutateAsync, isPending: false } as never)
    const onClose = vi.fn()
    render(
      <QueryClientProvider client={queryClient}>
        <ReturnStagedLineDialog orderId='order-1' taskId='task-1' line={line} onClose={onClose} />
      </QueryClientProvider>,
    )
    const quantity = screen.getByLabelText(texts.quantityLabel)
    expect(quantity).toHaveValue('2')

    fireEvent.click(screen.getByLabelText(texts.notNeeded))
    fireEvent.click(screen.getByRole('button', { name: texts.confirmReturn }))

    await waitFor(() => expect(quantity).toHaveValue('1'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.change(quantity, { target: { value: '2' } })
    expect(screen.getByText(i18n.t('partBlockers.returnDialog.quantityInvalid', { ns: 'workshop', max: 1 }))).toBeInTheDocument()
  })

  it('undoes an issue from before the cutover into the chosen bin, without asking for a quantity (AUT-631)', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    vi.mocked(partLinesApi.useUndoIssueWorkshopPartLine).mockReturnValue({ mutateAsync, isPending: false } as never)
    const onClose = vi.fn()
    render(
      <UndoIssueBinDialog orderId='order-1' taskId='task-1' line={{ ...line, consumedQty: 3 }} onClose={onClose} />,
    )
    expect(screen.getByRole('dialog')).toHaveTextContent('3 Stk. wurden vor der Übernahme entnommen')
    expect(screen.queryByLabelText(texts.quantityLabel)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: texts.confirmReturn }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: 'order-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      returnLocationId: 'bin-1',
    })
  })

  it('names the unit of the part, so litres are not shown as pieces (AUT-631)', () => {
    vi.mocked(partLinesApi.useUndoIssueWorkshopPartLine).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    render(
      <UndoIssueBinDialog orderId='order-1' taskId='task-1' line={{ ...line, consumedQty: 1.5, unit: 'l' }} onClose={vi.fn()} />,
    )
    expect(screen.getByRole('dialog')).toHaveTextContent('1,5 l wurden vor der Übernahme entnommen')
  })

  function renderReturnDialog() {
    const mutateAsync = vi.fn(async () => ({}))
    vi.mocked(partLinesApi.useReturnStagedWorkshopPartLine).mockReturnValue({ mutateAsync, isPending: false } as never)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReturnStagedLineDialog orderId='order-1' taskId='task-1' line={line} onClose={vi.fn()} />
      </QueryClientProvider>,
    )
    return {
      mutateAsync,
      quantity: screen.getByLabelText(texts.quantityLabel),
      confirm: screen.getByRole('button', { name: texts.confirmReturn }),
    }
  }

  const translated = (key: 'lineKeeps' | 'lineNewQuantity' | 'lineRemoved', qty = 0) =>
    i18n.t(`partBlockers.returnDialog.${key}`, { ns: 'workshop', qty })

  it('asks whether the part is still needed and books nothing without an answer (AUT-4402)', () => {
    const { mutateAsync, confirm } = renderReturnDialog()

    expect(screen.getByRole('radiogroup', { name: texts.demandLabel })).toBeInTheDocument()
    expect(screen.getByLabelText(texts.stillNeeded)).not.toBeChecked()
    expect(screen.getByLabelText(texts.notNeeded)).not.toBeChecked()
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAccessibleDescription(texts.demandRequired)
    fireEvent.click(confirm)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it.each([
    { kind: 'part', returned: '1', stillNeeded: true, outcome: () => translated('lineKeeps', 2) },
    { kind: 'part', returned: '1', stillNeeded: false, outcome: () => translated('lineNewQuantity', 1) },
    { kind: 'full', returned: '2', stillNeeded: true, outcome: () => translated('lineKeeps', 2) },
    { kind: 'full', returned: '2', stillNeeded: false, outcome: () => translated('lineRemoved') },
  ])(
    'shows what happens to the line on a $kind return with stillNeeded=$stillNeeded and sends the answer (AUT-4402)',
    async ({ returned, stillNeeded, outcome }) => {
      const { mutateAsync, quantity, confirm } = renderReturnDialog()

      fireEvent.change(quantity, { target: { value: returned } })
      fireEvent.click(screen.getByLabelText(stillNeeded ? texts.stillNeeded : texts.notNeeded))

      expect(screen.getByRole('status')).toHaveTextContent(outcome())
      expect(mutateAsync).not.toHaveBeenCalled()
      fireEvent.click(confirm)
      await waitFor(() =>
        expect(mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ quantity: Number(returned), stillNeeded }),
        ),
      )
    },
  )

  it('asks the same in English (AUT-4402)', async () => {
    await changeUiLanguage('en')
    vi.mocked(partLinesApi.useReturnStagedWorkshopPartLine).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReturnStagedLineDialog orderId='order-1' taskId='task-1' line={line} onClose={vi.fn()} />
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByLabelText('No, not needed'))

    expect(screen.getByRole('radiogroup', { name: 'Part still needed?' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Line will be removed.')
  })

  it('names the quantity still on order before removing a line', () => {
    render(<StagedLineRemoveDialog line={{ ...line, onOrderQty: 3 }} onClose={vi.fn()} onConfirm={vi.fn()} />)

    expect(screen.getByText(i18n.t('partBlockers.returnDialog.removeOnOrder', { ns: 'workshop', qty: 3 }))).toBeInTheDocument()
  })
})
