import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { DataTableActionsMenu } from './data-table-actions-menu'
import deCommon from '../../../../../locales/de/common.json'

afterEach(cleanup)

function renderMenu() {
  render(
    <>
      <DataTableActionsMenu>
        <button type="button">Eintrag</button>
      </DataTableActionsMenu>
      <button type="button">Daneben</button>
    </>,
  )
  return screen.getByRole('button', { name: deCommon.peek.moreActions })
}

const isOpen = (trigger: HTMLElement) => trigger.getAttribute('aria-expanded') === 'true'

describe('DataTableActionsMenu (AUT-4033)', () => {
  it('keeps its entries mounted while closed and toggles them with the "…" button', () => {
    const trigger = renderMenu()
    expect(isOpen(trigger)).toBe(false)
    expect(screen.getByText('Eintrag').parentElement).toHaveClass('hidden')

    fireEvent.click(trigger)
    expect(isOpen(trigger)).toBe(true)
    expect(screen.getByText('Eintrag').parentElement).not.toHaveClass('hidden')

    fireEvent.click(trigger)
    expect(isOpen(trigger)).toBe(false)
  })

  it('closes on Escape and returns the focus to the "…" button', () => {
    const trigger = renderMenu()
    fireEvent.click(trigger)
    fireEvent.keyDown(screen.getByText('Eintrag'), { key: 'Escape' })
    expect(isOpen(trigger)).toBe(false)
    expect(trigger).toHaveFocus()
  })

  it('closes on a press or a focus move outside, not inside', () => {
    const trigger = renderMenu()
    fireEvent.click(trigger)
    fireEvent.pointerDown(screen.getByText('Eintrag'))
    expect(isOpen(trigger)).toBe(true)
    fireEvent.pointerDown(screen.getByText('Daneben'))
    expect(isOpen(trigger)).toBe(false)

    fireEvent.click(trigger)
    fireEvent.focusOut(screen.getByText('Eintrag'), { relatedTarget: screen.getByText('Daneben') })
    expect(isOpen(trigger)).toBe(false)
  })

  it('stays open while a dialog of an entry is on screen', () => {
    const trigger = renderMenu()
    fireEvent.click(trigger)
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('role', 'dialog')
    fireEvent.pointerDown(screen.getByText('Daneben'))
    expect(isOpen(trigger)).toBe(true)
    dialog.remove()
  })
})
