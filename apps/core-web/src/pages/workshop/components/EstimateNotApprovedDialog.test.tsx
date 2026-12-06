import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EstimateNotApprovedDialog } from './EstimateNotApprovedDialog'
import type { EstimateApprovalGate } from '../hooks/useEstimateApprovalGate'

function gateWith(overrides: Partial<EstimateApprovalGate> = {}): EstimateApprovalGate {
  return {
    prompt: { estimateNumber: 'KV-2026-0004', resume: vi.fn() },
    busy: false,
    request: vi.fn(),
    dismiss: vi.fn(),
    proceed: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

describe('EstimateNotApprovedDialog', () => {
  it('names the estimate and offers the three options', () => {
    render(<EstimateNotApprovedDialog gate={gateWith()} />)

    expect(screen.getByRole('heading', { name: 'KVA KV-2026-0004 nicht freigegeben' })).toBeTruthy()
    const labels = screen
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter((label) => label !== 'Schließen' && label !== null)
    expect(labels).toEqual(['Abbrechen', 'Freigabe erfassen', 'Ohne Freigabe fortfahren'])
  })

  it('renders nothing while no step is blocked', () => {
    render(<EstimateNotApprovedDialog gate={gateWith({ prompt: null })} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes and scrolls to the estimate card to record the approval', () => {
    const scrollIntoView = vi.fn()
    const card = document.createElement('div')
    card.id = 'workshop-estimate-card'
    card.scrollIntoView = scrollIntoView
    document.body.appendChild(card)
    const gate = gateWith()
    render(<EstimateNotApprovedDialog gate={gate} />)

    fireEvent.click(screen.getByRole('button', { name: 'Freigabe erfassen' }))

    expect(gate.dismiss).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(gate.proceed).not.toHaveBeenCalled()
    card.remove()
  })

  it('cancels without proceeding', () => {
    const gate = gateWith()
    render(<EstimateNotApprovedDialog gate={gate} />)

    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))

    expect(gate.dismiss).toHaveBeenCalledTimes(1)
    expect(gate.proceed).not.toHaveBeenCalled()
  })

  it('needs a reason before it proceeds, then hands the reason over', async () => {
    const gate = gateWith()
    render(<EstimateNotApprovedDialog gate={gate} />)

    fireEvent.click(screen.getByRole('button', { name: 'Ohne Freigabe fortfahren' }))
    const confirm = screen.getByRole('button', { name: 'Fortfahren' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('Grund'), { target: { value: '  Kunde telefonisch einverstanden ' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)

    await waitFor(() => expect(gate.proceed).toHaveBeenCalledWith('Kunde telefonisch einverstanden'))
  })
})
