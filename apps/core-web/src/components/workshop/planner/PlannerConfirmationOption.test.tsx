import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PlannerConfirmationOption } from './PlannerConfirmationOption'

describe('PlannerConfirmationOption', () => {
  it('shows recipient in the preview and reports a change', () => {
    const onChange = vi.fn()
    render(
      <PlannerConfirmationOption
        visible
        contact={{ eligible: true, email: 'kunde@example.com' }}
        checked
        onCheckedChange={onChange}
        startAt="2026-08-21T07:30:00.000Z"
        timezone="Europe/Vienna"
      />,
    )
    expect(screen.getByRole('checkbox')).toBeChecked()
    expect(screen.getByTestId('planner-confirmation-preview')).toHaveTextContent('kunde@example.com')
    expect(screen.getByTestId('planner-confirmation-preview')).toHaveTextContent('21.08.2026, 09:30')
    fireEvent.click(screen.getByRole('checkbox'))
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('is disabled and unchecked when the customer has no usable address', () => {
    render(
      <PlannerConfirmationOption
        visible
        contact={{ eligible: false, reason: 'noEmail' }}
        checked
        onCheckedChange={vi.fn()}
        startAt=""
        timezone="Europe/Vienna"
      />,
    )
    expect(screen.getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it('renders nothing when not visible', () => {
    render(
      <PlannerConfirmationOption
        visible={false}
        contact={{ eligible: true, email: 'a@b.at' }}
        checked
        onCheckedChange={vi.fn()}
        startAt=""
        timezone="Europe/Vienna"
      />,
    )
    expect(screen.queryByTestId('planner-confirmation')).toBeNull()
  })
})
