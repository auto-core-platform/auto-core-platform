import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LeaveRowActions } from './LeaveRowActions'

afterEach(cleanup)

describe('LeaveRowActions', () => {
  it('renders nothing without actions', () => {
    const { container } = render(<LeaveRowActions actions={[]} label='Aktionen' />)
    expect(container).toBeEmptyDOMElement()
  })

  it('runs the chosen action from the visible menu', async () => {
    const onClick = vi.fn()
    render(<LeaveRowActions actions={[{ id: 'hrLeave.cancel', label: 'Stornieren', destructive: true, onClick }]} label='Aktionen' />)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Aktionen' }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stornieren' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
