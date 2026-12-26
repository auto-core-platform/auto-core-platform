import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDeductionAccounts } from '@/api/workshop-deductions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { DeductionDialog } from './DeductionDialog'
import { DeductionLineDetails } from './DeductionLineDetails'
import { requestDeductionDialog } from './deduction-request'

vi.mock('@/api/workshop-deductions', () => ({ useDeductionAccounts: vi.fn() }))

const accounts = (result: { data?: unknown[]; isError?: boolean }) =>
  vi.mocked(useDeductionAccounts).mockReturnValue({
    isError: false,
    ...result,
  } as unknown as ReturnType<typeof useDeductionAccounts>)

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
  // Radix selects need pointer capture helpers that jsdom lacks.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  accounts({ data: [{ id: 7, name: 'Abzüge', accountNumber: '8736' }] })
})

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => screen.getByRole('button', { name: 'Hinzufügen' })
const open = () => fireEvent.click(screen.getByTestId('task-deduction-trigger-t1'))

describe('DeductionDialog (AUT-4378)', () => {
  it('adds a negative gross line with its reason and account', async () => {
    const onAdd = vi.fn()
    render(<DeductionDialog taskId="t1" onAdd={onAdd} />)
    open()
    type('Text', ' Bonuskarte ')
    type('Betrag brutto (€)', '23,80')
    type('Grund', 'Karte eingelöst')
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Erlöskonto' }), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Abzüge (8736)' }))

    expect(submit()).toHaveProperty('disabled', false)
    fireEvent.click(submit())

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'FEE',
        itemNo: 'Bonuskarte',
        description: 'Bonuskarte',
        qty: 1,
        unitPrice: -23.8,
        grossUnitPrice: -23.8,
        deductionReason: 'Karte eingelöst',
        revenueGroupId: 7,
      }),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('names the first missing field under the disabled button', () => {
    render(<DeductionDialog taskId="t1" onAdd={vi.fn()} />)
    open()
    const reason = () => document.getElementById('deduction-add-reason')?.textContent

    expect(submit()).toHaveProperty('disabled', true)
    expect(reason()).toBe('Bitte Text eingeben')
    type('Text', 'Bonuskarte')
    expect(reason()).toBe('Bitte Betrag über 0 eingeben')
    type('Betrag brutto (€)', '5')
    expect(reason()).toBe('Bitte Grund eingeben')
    type('Grund', 'Karte')
    expect(reason()).toBe('Bitte Erlöskonto wählen')
  })

  it('says that no revenue account is set up', () => {
    accounts({ data: [] })
    render(<DeductionDialog taskId="t1" onAdd={vi.fn()} />)
    open()
    expect(screen.getByRole('alert').textContent).toBe('Keine Erlöskonten angelegt.')
  })

  it('says that the accounts could not be loaded, in English too', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    accounts({ isError: true })
    render(<DeductionDialog taskId="t1" onAdd={vi.fn()} />)
    open()
    expect(screen.getByRole('alert').textContent).not.toContain('deduction.')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
  })

  it('opens for its own task when the registry action asks, also before it is mounted', () => {
    requestDeductionDialog('t1')
    render(<DeductionDialog taskId="t1" onAdd={vi.fn()} />)
    expect(screen.getByRole('dialog').textContent).toContain('Negative Zeile mit eigenem Text.')
  })
})

describe('DeductionLineDetails (AUT-4378)', () => {
  const line = { id: 'l1', type: 'FEE' as const, itemNo: 'B', description: 'B', qty: 1, unitPrice: -20 }

  it('shows the reason and account of a deduction', () => {
    const { container } = render(
      <DeductionLineDetails item={{ ...line, deductionReason: 'Karte', revenueAccountName: 'Abzüge' }} />,
    )
    expect(container.textContent).toBe('AbzugGrund: KarteKonto: Abzüge')
  })

  it('renders nothing for another line', () => {
    const { container } = render(<DeductionLineDetails item={line} />)
    expect(container.textContent).toBe('')
  })
})
