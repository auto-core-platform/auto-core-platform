import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LineVatField } from './LineVatField'
import { LineTaxRatesContext } from './line-tax-rates-context'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function setup(props: Partial<React.ComponentProps<typeof LineVatField>> = {}, rates = [20, 10, 0]) {
  const onChange = vi.fn()
  const view = render(
    <LineTaxRatesContext.Provider value={rates}>
      <LineVatField lineName='Oil' readOnly={false} taxRate={20} onChange={onChange} {...props} />
    </LineTaxRatesContext.Provider>,
  )
  return { onChange, ...view }
}

describe('LineVatField (AUT-4368)', () => {
  it('offers the country rates and reports the chosen one', () => {
    const { onChange } = setup()
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['20 %', '10 %', '0 %'])
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '10' } })
    expect(onChange).toHaveBeenCalledWith({ taxRate: 10 })
    expect(screen.queryByLabelText('taskLineEditor.vatReasonAria')).toBeNull()
  })

  it('asks a 0 % line for a reason and commits it trimmed on blur and Enter', () => {
    const { onChange } = setup({ taxRate: 0 })
    const input = screen.getByLabelText('taskLineEditor.vatReasonAria')
    fireEvent.blur(input)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: ' Fee ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith({ taxReason: 'Fee' })
  })

  it('shows plain text when read only', () => {
    setup({ taxRate: 0, taxReason: 'Fee', readOnly: true })
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText(/0 % · Fee/)).toBeTruthy()
  })

  it('renders nothing for a line without a saved rate', () => {
    const { container } = setup({ taxRate: undefined })
    expect(container.innerHTML).toBe('')
  })
})
