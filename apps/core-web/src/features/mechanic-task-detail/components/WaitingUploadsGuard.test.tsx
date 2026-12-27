import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { guardedNavigation } from '@/lib/navigation-guard'
import { WaitingUploadsGuard } from './WaitingUploadsGuard'

beforeEach(async () => {
  await changeUiLanguage('de')
})

afterEach(cleanup)

const renderGuard = () =>
  render(
    <MemoryRouter>
      <WaitingUploadsGuard />
    </MemoryRouter>,
  )

describe('WaitingUploadsGuard (AUT-3198)', () => {
  it('makes the browser ask before a reload', () => {
    renderGuard()

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('holds back in-app navigation until the mechanic discards', () => {
    renderGuard()
    const proceed = vi.fn()

    act(() => guardedNavigation(proceed))
    expect(proceed).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }))
    expect(proceed).toHaveBeenCalledTimes(1)
  })

  it('stays on the page when the mechanic keeps editing', () => {
    renderGuard()
    const proceed = vi.fn()

    act(() => guardedNavigation(proceed))
    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }))

    expect(proceed).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
