import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CustomerRestrictedFilter } from './CustomerRestrictedFilter'

let restrictedCount: number | undefined
vi.mock('@/api/customer-list', () => ({
  useRestrictedCustomerCount: () => (restrictedCount === undefined ? undefined : { count: restrictedCount, isCapped: false }),
}))

const LABEL = 'Altbestand (DSGVO-eingeschränkt)'

describe('CustomerRestrictedFilter (AUT-632, AUT-2474)', () => {
  beforeEach(() => {
    restrictedCount = 3
  })

  it('renders the German label and toggles aria-pressed on click', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<CustomerRestrictedFilter restrictedOnly={false} onToggle={onToggle} />)

    const button = screen.getByRole('button', { name: LABEL })
    expect(button).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledWith(true)

    rerender(<CustomerRestrictedFilter restrictedOnly={true} onToggle={onToggle} />)
    expect(screen.getByRole('button', { name: LABEL })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows the hidden count only in the default list', () => {
    const { rerender } = render(<CustomerRestrictedFilter restrictedOnly={false} onToggle={vi.fn()} />)
    expect(screen.getByText('3 ausgeblendet')).toBeInTheDocument()

    rerender(<CustomerRestrictedFilter restrictedOnly={true} onToggle={vi.fn()} />)
    expect(screen.queryByText('3 ausgeblendet')).toBeNull()
  })

  it.each([0, undefined])('renders nothing when no restricted customer exists (count %s)', (count) => {
    restrictedCount = count
    render(<CustomerRestrictedFilter restrictedOnly={false} onToggle={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps the active filter visible even when the count is 0', () => {
    restrictedCount = 0
    render(<CustomerRestrictedFilter restrictedOnly={true} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: LABEL })).toHaveAttribute('aria-pressed', 'true')
  })
})
