import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { ShortBreakDays } from './ShortBreakDays'

registerGermanUiForTests()

afterEach(cleanup)

function renderDays(linked: boolean) {
  return render(
    <MemoryRouter>
      <ShortBreakDays employeeId='employee-1' name='Ada Lovelace' days={['2026-08-03']} linked={linked} />
    </MemoryRouter>,
  )
}

describe('ShortBreakDays', () => {
  it('links each day to the day view for readers who have one', () => {
    renderDays(true)

    expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('day=2026-08-03'))
  })

  it('AUT-3018: shows the days as plain text for readers without the team day view', () => {
    renderDays(false)

    expect(screen.getByText('03.08.2026')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
