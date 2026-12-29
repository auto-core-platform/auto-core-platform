import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PayerChangePreview, PayerChangeTarget } from '@/api/workshop'
import type { WorkshopTask } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import deErrors from '../../../../../locales/de/errors.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { usePayerChange } from './usePayerChange'

const preview = vi.fn()
const update = vi.fn()
const undo = vi.fn()

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/workshop', () => ({
  usePayerChangePreview: () => ({ mutateAsync: preview, isPending: false }),
  useUpdateWorkshopTask: () => ({ mutateAsync: update, isPending: false }),
  useUndoPayerChange: () => ({ mutateAsync: undo }),
}))

registerGermanUiForTests()

const texts = deWorkshop.payerPrices
const task = { id: 'task-1', cost_bearer: 'CUSTOMER' } as WorkshopTask
const line = (lineId: string, description: string, newUnitPrice: string, manual = false) => ({
  lineId,
  itemNo: lineId,
  description,
  manual,
  oldUnitPrice: '100.00',
  newUnitPrice,
  oldDiscountPercent: null,
  newDiscountPercent: null,
})
const shown: PayerChangePreview = {
  state: 'state-1',
  lines: [line('l1', 'Bremsbelag', '92.00'), line('l2', 'Sonderteil', '50.00', true)],
  oldTotal: '200.00',
  newTotal: '192.00',
  newTotalWithManual: '142.00',
  unresolved: [],
}

type HarnessProps = {
  target?: PayerChangeTarget
  payerNames?: { from: string; to: string }
}

function Harness({ target = { costBearer: 'WARRANTY' }, payerNames }: HarnessProps) {
  const payerChange = usePayerChange('wo-1')
  return (
    <>
      <button
        type="button"
        onClick={() => void payerChange.change({ task, target, payerNames, failure: 'failed' })}
      >
        change
      </button>
      {payerChange.dialog}
    </>
  )
}

const start = async () => {
  render(<Harness />)
  fireEvent.click(screen.getByText('change'))
}
const decision = () => (update.mock.calls[0]![0] as { priceDecision: Record<string, unknown> }).priceDecision

describe('payer change with prices (AUT-4749)', () => {
  beforeEach(() => {
    preview.mockReset().mockResolvedValue(shown)
    update.mockReset().mockResolvedValue({})
    undo.mockReset().mockResolvedValue({})
    vi.mocked(toast.success).mockReset()
    vi.mocked(toast.error).mockReset()
  })
  afterEach(cleanup)

  it('shows old and new price per line, the new total and the hand-entered prices apart', async () => {
    await start()

    expect(await screen.findByRole('dialog')).toHaveTextContent('Zahler: Kunde → Garantie')
    expect(screen.getByRole('dialog')).toHaveTextContent('Preise für Garantie übernehmen?')
    expect(screen.getByTestId('payer-prices-lines')).toHaveTextContent(/Bremsbelag.*100,00.*92,00/)
    expect(screen.getByTestId('payer-prices-manual')).toHaveTextContent('Sonderteil')
    expect(screen.getByTestId('payer-prices-total')).toHaveTextContent(/200,00.*192,00/)
    expect(update).not.toHaveBeenCalled()
  })

  it('takes over the new prices with the main button, hand-entered ones only when ticked', async () => {
    await start()
    fireEvent.click(await screen.findByRole('checkbox', { name: texts.recalculate }))
    expect(screen.getByTestId('payer-prices-total')).toHaveTextContent(/142,00/)
    fireEvent.click(screen.getByRole('button', { name: texts.take }))

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0]![0]).toMatchObject({ taskId: 'task-1', costBearer: 'WARRANTY' })
    expect(decision()).toMatchObject({ choice: 'NEW', recalculateManual: true, state: 'state-1' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the prices when asked to', async () => {
    await start()
    fireEvent.click(await screen.findByRole('button', { name: texts.keep }))

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(decision()).toMatchObject({ choice: 'KEEP' })
  })

  it('changes nothing on cancel', async () => {
    await start()
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(update).not.toHaveBeenCalled()
  })

  it('asks nothing when no price changes and offers Rückgängig', async () => {
    preview.mockResolvedValue({ ...shown, lines: [] })
    await start()

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
    const [message, options] = vi.mocked(toast.success).mock.calls[0]! as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect([message, options.action.label]).toEqual([texts.changed, texts.undo])
    options.action.onClick()
    await waitFor(() =>
      expect(undo).toHaveBeenCalledWith({ orderId: 'wo-1', taskId: 'task-1', changeId: decision().changeId }),
    )
  })

  it('says what failed when the task was changed meanwhile', async () => {
    update.mockRejectedValue({ response: { status: 409, data: { code: 'WORKSHOP_PAYER_CHANGE_STALE' } } })
    await start()
    fireEvent.click(await screen.findByRole('button', { name: texts.take }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.WORKSHOP_PAYER_CHANGE_STALE))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('names old and new payer when only the payer changes', async () => {
    render(
      <Harness target={{ payerCustomerId: 'c-2' }} payerNames={{ from: 'Alt GmbH', to: 'Hersteller GmbH' }} />,
    )
    fireEvent.click(screen.getByText('change'))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Zahler: Alt GmbH → Hersteller GmbH')
    expect(dialog).toHaveTextContent('Preise für Hersteller GmbH übernehmen?')
  })

  it('names the labor line that has no customer rate to go back to', async () => {
    preview.mockResolvedValue({
      ...shown,
      lines: [],
      unresolved: [{ lineId: 'l3', description: 'Arbeitszeit', unitPrice: '70.00' }],
    })
    await start()

    expect(await screen.findByTestId('payer-prices-unresolved')).toHaveTextContent(/Arbeitszeit.*70,00/)
    expect(update).not.toHaveBeenCalled()
  })

  it('speaks English too', async () => {
    await changeUiLanguage('en')
    await start()

    expect(await screen.findByRole('button', { name: enWorkshop.payerPrices.take })).toBeInTheDocument()
  })
})
