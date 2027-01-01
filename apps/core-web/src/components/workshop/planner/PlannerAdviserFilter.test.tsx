import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PlannerAdviserSelect, PlannerAdviserStatus } from './PlannerAdviserFilter'

registerGermanUiForTests()

const copy = deWorkshop.serviceAdvisor.planner

describe('PlannerAdviserStatus (AUT-4906)', () => {
  it.each([
    [1, '1 passender Termin'],
    [3, '3 passende Termine'],
  ])('names %i matching appointments and resets the filter', (count, text) => {
    const onReset = vi.fn()
    render(<PlannerAdviserStatus count={count} missingLink={false} onReset={onReset} />)
    expect(screen.getByRole('status')).toHaveTextContent(text)
    fireEvent.click(screen.getByRole('button', { name: copy.reset }))
    expect(onReset).toHaveBeenCalledOnce()
  })

  it('says that nothing matches, and for "Meine" what is needed', () => {
    const { rerender } = render(<PlannerAdviserStatus count={0} missingLink={false} onReset={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toBe(copy.noMatch)
    rerender(<PlannerAdviserStatus count={0} missingLink onReset={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent(`${copy.noMatch} ${copy.mineHint}`)
  })
})

describe('PlannerAdviserSelect (AUT-4906)', () => {
  const options = [{ value: 'e1', label: 'Eva Annahme' }]

  it('shows the chosen person, all without a choice and no raw id for an unknown one', () => {
    const { rerender } = render(<PlannerAdviserSelect options={options} value="e1" onChange={vi.fn()} />)
    const select = () => screen.getByRole('combobox', { name: deWorkshop.serviceAdvisor.label })
    expect(select()).toHaveTextContent('Eva Annahme')
    rerender(<PlannerAdviserSelect options={options} value={undefined} onChange={vi.fn()} />)
    expect(select()).toHaveTextContent(copy.all)
    rerender(<PlannerAdviserSelect options={options} value="e9" onChange={vi.fn()} />)
    expect(select()).toHaveTextContent('Serviceberater: ausgewählt')
  })
})
