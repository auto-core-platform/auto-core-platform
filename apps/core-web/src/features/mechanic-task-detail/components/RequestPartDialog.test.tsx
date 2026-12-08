import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import { EMPTY_PART_REQUEST_FORM } from '../constants'
import { validatePartRequest, type PartRequestFieldErrors } from '../part-request'
import type { PartRequestForm } from '../types'
import { RequestPartDialog } from './RequestPartDialog'

const copy = deWorkshop.mechanic.taskDetail.requestPart
const validation = deWorkshop.mechanic.taskDetail.partRequest.validation

const suggestionsMock = vi.hoisted(() => ({ data: [] as unknown[], isSuccess: true }))
vi.mock('@/api/mechanic', () => ({ useMechanicPartSuggestions: () => suggestionsMock }))

function Harness({ onSubmit }: { onSubmit: (form: PartRequestForm) => void }) {
  const [form, setForm] = useState<PartRequestForm>(EMPTY_PART_REQUEST_FORM)
  const [errors, setErrors] = useState<PartRequestFieldErrors>({})
  return (
    <RequestPartDialog
      open
      taskId="task-1"
      partForm={form}
      partFormErrors={errors}
      pending={false}
      onOpenChange={vi.fn()}
      onFormChange={(updates) => setForm((previous) => ({ ...previous, ...updates }))}
      onSubmit={() => {
        const next = validatePartRequest(form)
        setErrors(next)
        if (Object.keys(next).length === 0) onSubmit(form)
      }}
    />
  )
}

describe('RequestPartDialog', () => {
  beforeEach(() => {
    suggestionsMock.data = []
  })

  it('marks required fields and starts with quantity 1', () => {
    render(<Harness onSubmit={vi.fn()} />)
    expect(screen.getByLabelText(new RegExp(copy.search))).toBeRequired()
    expect(screen.getByRole('spinbutton')).toHaveValue(1)
    expect(screen.getByText(copy.requiredLegend)).toBeInTheDocument()
  })

  it('shows every field error at the field when submitting empty', () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    expect(screen.getByText(validation.descriptionRequired)).toBeInTheDocument()
    expect(screen.getByText(validation.quantityMin)).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits with a description only, without a part number', () => {
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText(new RegExp(copy.search)), { target: { value: 'Ölfilter Continental' } })
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    expect(onSubmit).toHaveBeenCalledWith({ itemNo: '', description: 'Ölfilter Continental', qty: '1' })
  })

  it('picks a catalog suggestion, shows availability without prices and sends its part number', () => {
    suggestionsMock.data = [
      { sku: 'OF-1013-CON', name: 'Ölfilter Continental', ean: '4001234', inStock: true },
      { sku: 'OF-1013-BOS', name: 'Ölfilter Bosch', ean: null, inStock: false },
    ]
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText(new RegExp(copy.search)), { target: { value: 'ölfilter' } })
    expect(screen.getByText(copy.inStock)).toBeInTheDocument()
    expect(screen.getByText(copy.outOfStock)).toBeInTheDocument()
    expect(screen.queryByText(/€/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Ölfilter Continental/ }))
    expect(screen.getByText(copy.partNo.replace('{{itemNo}}', 'OF-1013-CON'))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.submit }))
    expect(onSubmit).toHaveBeenCalledWith({
      itemNo: 'OF-1013-CON',
      description: 'Ölfilter Continental',
      qty: '1',
    })
  })

  it('steps the quantity with plus and minus buttons and never below 1', () => {
    render(<Harness onSubmit={vi.fn()} />)
    const qty = screen.getByRole('spinbutton')
    fireEvent.click(screen.getByRole('button', { name: copy.quantityIncrease }))
    expect(qty).toHaveValue(2)
    fireEvent.click(screen.getByRole('button', { name: copy.quantityDecrease }))
    fireEvent.click(screen.getByRole('button', { name: copy.quantityDecrease }))
    expect(qty).toHaveValue(1)
  })
})
