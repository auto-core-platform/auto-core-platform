import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage, initI18n } from '@/lib/i18n'
import { addTaskLineConflicts, changedLineValues, clearTaskLineConflicts, type LineConflict } from '@/lib/task-line-conflicts'
import { discountPatch } from './line-discount'
import { formatCurrency } from '@/lib/utils'
import { deWorkshop } from '@/test/de-workshop'
import { LineConflictNotice } from './LineConflictNotice'
import type { TaskLineItem } from './TaskLineItemEditor'

const texts = deWorkshop.taskLineEditor.conflict
const line: TaskLineItem = { id: 'li-1', type: 'PART', itemNo: 'P-1', description: 'Bremsbelag', qty: 1, unitPrice: 150 }

function renderNotice(conflicts: LineConflict[], lines: TaskLineItem[] = [line]) {
  const updates = { onQuantity: vi.fn(), onUnitPrice: vi.fn(), onDiscount: vi.fn(), onActualHours: vi.fn() }
  render(<LineConflictNotice taskId="task-1" lines={lines} updates={updates} />)
  act(() => addTaskLineConflicts('task-1', conflicts))
  return updates
}

describe('LineConflictNotice (AUT-4067)', () => {
  beforeAll(async () => {
    await initI18n()
    await changeUiLanguage('de')
  })

  afterEach(() => {
    cleanup()
    clearTaskLineConflicts('task-1')
  })

  it('names the saved price and the own entry, and Übernehmen saves the own entry', () => {
    const updates = renderNotice([{ lineId: 'li-1', field: 'unitPrice', mine: 120 }])

    expect(screen.getByRole('alert').textContent).toContain(
      `Bremsbelag – Preis gespeichert: ${formatCurrency(150)}. Ihre Eingabe: ${formatCurrency(120)}`,
    )
    fireEvent.click(screen.getByRole('button', { name: texts.apply }))

    expect(updates.onUnitPrice).toHaveBeenCalledWith('li-1', 120)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Verwerfen drops the own entry without saving', () => {
    const updates = renderNotice([{ lineId: 'li-1', field: 'qty', mine: 3 }])

    fireEvent.click(screen.getByRole('button', { name: texts.discard }))

    expect(updates.onQuantity).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps the entry of a removed line, without Übernehmen', () => {
    renderNotice([{ lineId: 'li-gone', field: 'qty', mine: 3 }])

    expect(screen.getByRole('alert').textContent).toContain('Position wurde entfernt. Ihre Eingabe (Menge): 3')
    expect(screen.queryByRole('button', { name: texts.apply })).toBeNull()
  })

  it('saves a refused discount as a discount', () => {
    const updates = renderNotice([{ lineId: 'li-1', field: 'discount', mine: 10, mode: 'PERCENTAGE' }])

    fireEvent.click(screen.getByRole('button', { name: texts.apply }))

    expect(updates.onDiscount).toHaveBeenCalledWith('li-1', { lineDiscountPercent: 10, lineDiscountAmount: undefined })
  })

  it.each([
    ['EUR to percent', { lineDiscountAmount: 10 }, { mode: 'PERCENTAGE' as const, mine: 5 }, `${formatCurrency(10)}. Ihre Eingabe: 5 %`],
    ['percent to EUR', { lineDiscountPercent: 5 }, { mode: 'FLAT_AMOUNT' as const, mine: 10 }, `5 %. Ihre Eingabe: ${formatCurrency(10)}`],
  ])('shows one notice for a refused switch from %s', (_case, stored, typed, expected) => {
    const updates = renderNotice(
      changedLineValues([line], [{ ...line, ...(typed.mode === 'PERCENTAGE' ? { lineDiscountPercent: typed.mine } : { lineDiscountAmount: typed.mine }) }]),
      [{ ...line, ...stored }],
    )

    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert').textContent).toContain(`Rabatt gespeichert: ${expected}`)
    fireEvent.click(screen.getByRole('button', { name: texts.apply }))

    expect(updates.onDiscount).toHaveBeenCalledWith('li-1', discountPatch(typed.mode, typed.mine))
  })

  it('saves emptied actual hours as empty, not as 0', () => {
    const updates = renderNotice([{ lineId: 'li-1', field: 'actualHours', mine: null }], [{ ...line, actualHours: 2 }])

    fireEvent.click(screen.getByRole('button', { name: texts.apply }))

    expect(updates.onActualHours).toHaveBeenCalledWith('li-1', null)
  })

  it('shows nothing when the other person saved the same value', () => {
    renderNotice([{ lineId: 'li-1', field: 'unitPrice', mine: 150 }])

    expect(screen.queryByRole('alert')).toBeNull()
  })
})
