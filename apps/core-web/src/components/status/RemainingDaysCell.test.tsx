import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ExpiredAwareDate, RemainingDaysCell } from './RemainingDaysCell'

afterEach(cleanup)

const TODAY = '2026-12-06'

describe('RemainingDaysCell', () => {
  it.each([
    ['2026-12-06', 'heute'],
    ['2026-12-07', 'morgen'],
    ['2026-12-16', 'in 10 Tagen'],
    ['2026-12-05', 'seit 1 Tag'],
    ['2026-12-01', 'seit 5 Tagen'],
  ])('shows %s as "%s"', (endsOn, text) => {
    render(<RemainingDaysCell endsOn={endsOn} today={TODAY} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('colours red up to 7 days, yellow up to 30 and green beyond', () => {
    const cases: [string, string][] = [
      ['2026-12-06', 'text-destructive'],
      ['2026-12-26', 'text-warning'],
      ['2027-01-20', 'text-success'],
    ]
    for (const [endsOn, className] of cases) {
      const { container, unmount } = render(<RemainingDaysCell endsOn={endsOn} today={TODAY} />)
      expect(container.firstElementChild).toHaveClass(className)
      unmount()
    }
  })
})

describe('ExpiredAwareDate', () => {
  it('marks an end day before today grey as abgelaufen', () => {
    render(<ExpiredAwareDate endsOn="2025-12-16" label="16.12.2025" today={TODAY} />)
    expect(screen.getByText('abgelaufen')).toBeInTheDocument()
    expect(screen.getByText(/16\.12\.2025/)).toHaveClass('text-muted-foreground')
  })

  it('leaves a running period and the end day itself unmarked', () => {
    render(<ExpiredAwareDate endsOn={TODAY} label="06.12.2026" today={TODAY} />)
    expect(screen.getByText('06.12.2026')).toBeInTheDocument()
    expect(screen.queryByText('abgelaufen')).not.toBeInTheDocument()
  })
})
