import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DayStepper, shiftIsoDay } from './day-stepper'

function Harness({ initial }: { initial: string }) {
  const [day, setDay] = useState(initial)
  return <DayStepper id="day" value={day} today="2026-12-12" onChange={setDay} />
}

describe('shiftIsoDay', () => {
  it('crosses month and year boundaries', () => {
    expect(shiftIsoDay('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftIsoDay('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('DayStepper', () => {
  it('steps one day back and forward and jumps to today', () => {
    render(<Harness initial="2026-12-12" />)
    const input = screen.getByRole('textbox') as HTMLInputElement
    expect(input.value).toBe('12.12.2026')
    fireEvent.click(screen.getByRole('button', { name: /Vortag/ }))
    expect(input.value).toBe('11.12.2026')
    fireEvent.click(screen.getByRole('button', { name: /Folgetag/ }))
    fireEvent.click(screen.getByRole('button', { name: /Folgetag/ }))
    expect(input.value).toBe('13.12.2026')
    fireEvent.click(screen.getByRole('button', { name: /^Heute$/ }))
    expect(input.value).toBe('12.12.2026')
  })

  it('disables the today button on today', () => {
    render(<Harness initial="2026-12-12" />)
    expect(screen.getByRole('button', { name: /^Heute$/ })).toBeDisabled()
  })
})
