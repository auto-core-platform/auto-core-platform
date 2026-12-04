import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CustomerRestrictedFilter } from './CustomerRestrictedFilter'

describe('CustomerRestrictedFilter (AUT-632)', () => {
  it('renders the German label and toggles aria-pressed on click', () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <CustomerRestrictedFilter restrictedOnly={false} onToggle={onToggle} />,
    )

    const button = screen.getByRole('button', { name: 'Eingeschränkt' })
    expect(button).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledWith(true)

    rerender(
      <CustomerRestrictedFilter restrictedOnly={true} onToggle={onToggle} />,
    )
    expect(screen.getByRole('button', { name: 'Eingeschränkt' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})
