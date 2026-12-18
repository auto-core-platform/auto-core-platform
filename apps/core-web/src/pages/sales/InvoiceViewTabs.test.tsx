import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { InvoiceViewTabs } from './InvoiceViewTabs'

registerGermanUiForTests()

describe('InvoiceViewTabs (AUT-2457)', () => {
  it('WHEN orders wait for an invoice THEN the list tab is active and Abzurechnen (n) stays selectable', () => {
    const onChange = vi.fn()
    render(<InvoiceViewTabs view="list" onChange={onChange} backlogTotal={7} />)
    expect(screen.getByTestId('invoice-tab-list').getAttribute('data-state')).toBe('active')
    const backlog = screen.getByTestId('invoice-tab-backlog')
    expect(backlog.textContent).toBe('Abzurechnen (7)')
    fireEvent.mouseDown(backlog)
    expect(onChange).toHaveBeenCalledWith('backlog')
  })

  it('WHEN nothing waits for an invoice THEN no tabs render', () => {
    render(<InvoiceViewTabs view="list" onChange={vi.fn()} backlogTotal={0} />)
    expect(screen.queryByTestId('invoice-view-tabs')).toBeNull()
  })
})
