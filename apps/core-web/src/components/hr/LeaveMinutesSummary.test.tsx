import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { LeaveMinutesSummary } from './LeaveMinutesSummary'

registerGermanUiForTests()

afterEach(() => {
  cleanup()
})

describe('LeaveMinutesSummary', () => {
  it('renders days with the exact minutes as tooltip', () => {
    render(<LeaveMinutesSummary minutes={12875} avgMinutesPerWorkday={515} />)

    const days = screen.getByText('25 Tage')
    expect(days).toHaveAttribute('title', '12875 Min.')
    expect(screen.queryByText(/12875/)).not.toBeInTheDocument()
  })

  it('uses one decimal and the singular for one day', () => {
    const { rerender } = render(<LeaveMinutesSummary minutes={9960} avgMinutesPerWorkday={480} />)
    expect(screen.getByText('20,8 Tage')).toBeInTheDocument()

    rerender(<LeaveMinutesSummary minutes={480} avgMinutesPerWorkday={480} />)
    expect(screen.getByText('1 Tag')).toBeInTheDocument()
  })

  it('falls back to minutes while the average workday is unknown', () => {
    render(<LeaveMinutesSummary minutes={500} avgMinutesPerWorkday={0} />)

    expect(screen.getByText('500 Min.')).toBeInTheDocument()
    expect(screen.queryByText(/Tage|days/)).not.toBeInTheDocument()
  })
})
