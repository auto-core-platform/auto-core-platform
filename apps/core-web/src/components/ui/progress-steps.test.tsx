import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ProgressSteps } from './progress-steps'

afterEach(cleanup)

const STEPS = [
  { id: 'a', label: 'One' },
  { id: 'b', label: 'Two' },
  { id: 'c', label: 'Three' },
]

function states() {
  const list = screen.getByRole('list', { name: 'Progress' })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => [item.textContent, item.getAttribute('data-state'), item.getAttribute('aria-current')])
}

describe('ProgressSteps', () => {
  it('marks steps before the current one as done and the current one with aria-current="step"', () => {
    render(<ProgressSteps steps={STEPS} current={1} label="Progress" />)
    expect(states()).toEqual([
      ['One', 'done', null],
      ['Two', 'current', 'step'],
      ['Three', 'upcoming', null],
    ])
  })

  it('shows every step as upcoming while no step is reached (-1)', () => {
    render(<ProgressSteps steps={STEPS} current={-1} label="Progress" />)
    expect(states().map(([, state, aria]) => [state, aria])).toEqual([
      ['upcoming', null],
      ['upcoming', null],
      ['upcoming', null],
    ])
  })

  it('has no interactive elements (read-only)', () => {
    render(<ProgressSteps steps={STEPS} current={2} label="Progress" />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('wraps on narrow screens', () => {
    render(<ProgressSteps steps={STEPS} current={0} label="Progress" />)
    expect(screen.getByRole('list', { name: 'Progress' }).className).toContain('flex-wrap')
  })
})
