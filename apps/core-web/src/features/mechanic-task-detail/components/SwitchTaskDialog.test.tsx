import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deWorkshop from '../../../../../../locales/de/workshop.json'
import { SwitchTaskDialog } from './SwitchTaskDialog'

const text = deWorkshop.mechanic.taskDetail.switch

function renderDialog(selectedReason: Parameters<typeof SwitchTaskDialog>[0]['selectedReason'], onConfirm = vi.fn()) {
  render(
    <SwitchTaskDialog
      open
      selectedReason={selectedReason}
      runningTask={null}
      retrying={false}
      pending={false}
      onOpenChange={vi.fn()}
      onSelectReason={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  return { onConfirm }
}

afterEach(cleanup)

describe('SwitchTaskDialog (AUT-2612)', () => {
  it('asks why, preselects nothing and locks confirm with the reason right below', () => {
    renderDialog(null)

    expect(screen.getByText(text.description)).toBeInTheDocument()
    for (const label of Object.values(text.reasons)) {
      expect(screen.getByRole('radio', { name: label })).toHaveAttribute('aria-checked', 'false')
    }
    expect(text.reasons.SWITCHED_TO_HIGHER_PRIORITY).toBe('Andere Aufgabe hat Vorrang')
    const confirm = screen.getByRole('button', { name: text.confirm })
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAttribute('aria-describedby', 'switch-reason-required')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.reasonRequired)
  })

  it('enables confirm once a reason is chosen and shows no reason line', () => {
    const { onConfirm } = renderDialog('WAITING_CUSTOMER')

    expect(screen.getByRole('radio', { name: text.reasons.WAITING_CUSTOMER })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: text.confirm }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
