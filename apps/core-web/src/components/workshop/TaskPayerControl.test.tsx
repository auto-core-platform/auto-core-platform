import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WarrantyPayerOptions, WorkshopTask } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { TaskPayerControl } from './TaskPayerControl'

const mutateAsync = vi.fn()
const state: { options?: WarrantyPayerOptions; isError: boolean } = { isError: false }

vi.mock('@/components/workshop/PayerSettingsHint', () => ({ PayerSettingsHint: () => <a href="/settings/finance">payer settings</a> }))
vi.mock('@/api/warranty-payer-options', () => ({
  useWarrantyPayerOptions: () => ({ data: state.options, isError: state.isError }),
}))
vi.mock('@/api/workshop', () => ({
  useUpdateWorkshopTask: () => ({ mutateAsync, isPending: false }),
  // No price would change, so the payer is changed without a question (AUT-4749).
  usePayerChangePreview: () => ({
    mutateAsync: vi.fn().mockResolvedValue({ state: 'state-1', lines: [], unresolved: [] }),
    isPending: false,
  }),
  useUndoPayerChange: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/components/customers/BillToCustomerPicker', () => ({
  BillToCustomerPicker: (props: {
    value: { name: string } | null
    suggestions: Array<{ id: string; name: string }>
    clearable: boolean
    disabled: boolean
    onChange: (next: { id: string; name: string } | null) => void
  }) => (
    <div>
      <span data-testid="value">{props.value?.name ?? '-'}</span>
      {props.suggestions.map((option) => (
        <button key={option.id} type="button" disabled={props.disabled} onClick={() => props.onChange(option)}>
          {option.name}
        </button>
      ))}
      {props.clearable ? (
        <button type="button" onClick={() => props.onChange(null)}>
          reset
        </button>
      ) : null}
    </div>
  ),
}))

registerGermanUiForTests()

const texts = deWorkshop.taskPayer
const task = { id: 'task-1', cost_bearer: 'WARRANTY' } as WorkshopTask
const proposal = (payer: string | null, name: string | null, source: 'VEHICLE_WARRANTY' | 'SETTING' | null) => ({
  task_id: 'task-1',
  cost_bearer: 'WARRANTY' as const,
  payer_customer_id: payer,
  payer_name: name,
  source,
})
const proposed: WarrantyPayerOptions = {
  task_proposals: [proposal('ins', 'Versicherer AG', 'VEHICLE_WARRANTY')],
  task_payers: [],
  possible_payers: [{ id: 'maker', name: 'Hersteller GmbH' }],
}

const show = (readOnly = false) =>
  render(<TaskPayerControl workshopOrderId="wo-1" task={task} readOnly={readOnly} />)

describe('TaskPayerControl (AUT-4587)', () => {
  beforeEach(() => {
    state.options = proposed
    state.isError = false
    mutateAsync.mockReset()
    mutateAsync.mockResolvedValue({})
  })
  afterEach(cleanup)

  it('WHEN a warranty is stored on the vehicle THEN its insurer is proposed with the source', () => {
    show()
    expect(screen.getByTestId('value').textContent).toBe('Versicherer AG')
    expect(screen.getByText(texts.source.VEHICLE_WARRANTY)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'reset' })).toBeNull()
  })

  it('WHEN the lines of the task go to two payers THEN both are named and no single source', () => {
    state.options = {
      ...proposed,
      task_proposals: [...proposed.task_proposals, proposal('maker', 'Hersteller GmbH', 'SETTING')],
    }
    show()
    expect(screen.getByTestId('value').textContent).toBe('Versicherer AG, Hersteller GmbH')
    expect(screen.queryByText(texts.source.VEHICLE_WARRANTY)).toBeNull()
    expect(screen.queryByText(texts.missing)).toBeNull()
  })

  it('WHEN another marked payer is picked THEN it is saved on the task', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Hersteller GmbH' }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'wo-1', taskId: 'task-1', payerCustomerId: 'maker' })),
    )
  })

  it('WHEN a payer is chosen on the task THEN it is shown and can be reset to the proposal', async () => {
    state.options = {
      ...proposed,
      task_payers: [{ task_id: 'task-1', payer_customer_id: 'maker', payer_name: 'Hersteller GmbH' }],
    }
    show()
    expect(screen.getByTestId('value').textContent).toBe('Hersteller GmbH')
    expect(screen.queryByText(texts.source.VEHICLE_WARRANTY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'reset' }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ orderId: 'wo-1', taskId: 'task-1', payerCustomerId: null })),
    )
  })

  it('WHEN no payer is found THEN the selection says so', () => {
    state.options = {
      ...proposed,
      task_proposals: [proposal(null, null, null)],
    }
    show()
    expect(screen.getByRole('alert').textContent).toBe(texts.missing)
    expect(screen.getByRole('link', { name: 'payer settings' })).toHaveAttribute('href', '/settings/finance')
  })

  it('WHEN the order is locked THEN the payer cannot be changed', () => {
    show(true)
    expect(screen.getByRole('button', { name: 'Hersteller GmbH' })).toBeDisabled()
  })

  it('WHEN the payer options cannot be loaded THEN the error is said', () => {
    state.options = undefined
    state.isError = true
    show()
    expect(screen.getByText(texts.loadFailed).textContent).toBe(texts.loadFailed)
    expect(screen.queryByTestId('value')).toBeNull()
  })
})
