import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { PurchaseBillFormModel } from '../form-model'
import { PurchaseBillDueSuggestion } from './PurchaseBillDueSuggestion'

const accessMock = vi.hoisted(() => ({ allowed: true }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/access/access', async (original) => ({
  ...(await original<typeof import('@/access/access')>()),
  canAny: () => accessMock.allowed,
}))

const form = (dueSuggestion: string | null) =>
  ({ initialData: { id: 'bill-1' }, dueSuggestion, setDueDate: vi.fn(), queueSave: vi.fn() }) as unknown as PurchaseBillFormModel

const renderSuggestion = (model: PurchaseBillFormModel) =>
  render(
    <MemoryRouter>
      <PurchaseBillDueSuggestion form={model} />
    </MemoryRouter>,
  )

describe('PurchaseBillDueSuggestion (AUT-3260)', () => {
  it('takes over the due date of the payment terms with one click and saves it', () => {
    accessMock.allowed = true
    const model = form('2026-11-15')
    renderSuggestion(model)

    fireEvent.click(screen.getByRole('button', { name: /15\.11\.2026/ }))

    expect(model.setDueDate).toHaveBeenCalledWith(null)
    expect(model.queueSave).toHaveBeenCalledWith({ dueDate: '2026-11-15' }, true)
  })

  it.each([
    ['nothing to suggest', null, true],
    ['no permission to edit bills', '2026-11-15', false],
  ])('shows no button with %s', (_case, suggestion, allowed) => {
    accessMock.allowed = allowed
    renderSuggestion(form(suggestion))

    expect(screen.queryByRole('button')).toBeNull()
  })
})
