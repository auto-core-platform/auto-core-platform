import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSingleKeyShortcutsEnabled } from '@/features/shortcuts/single-key-shortcuts-setting'
import { PlannerDateNav } from './PlannerDateNav'

function Probe() {
  return <div data-testid="search">{useLocation().search}</div>
}

/** The planner page derives the shown date from `?date=` (AUT-2080); the harness does the same. */
function NavWithUrlDate(props: Omit<React.ComponentProps<typeof PlannerDateNav>, 'anchorDate'>) {
  const [params] = useSearchParams()
  return <PlannerDateNav {...props} anchorDate={params.get('date') ?? '2026-08-25'} />
}

function renderNav(url = '/workshop/planner', viewMode: 'day' | 'week' = 'week') {
  const shiftAnchor = vi.fn()
  const setAnchorDate = vi.fn()
  render(
    <MemoryRouter initialEntries={[url]}>
      <NavWithUrlDate
        viewMode={viewMode}
        timezone="Europe/Vienna"
        shiftAnchor={shiftAnchor}
        setAnchorDate={setAnchorDate}
      />
      <Probe />
    </MemoryRouter>,
  )
  return { shiftAnchor, setAnchorDate }
}

describe('PlannerDateNav shortcuts', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setSingleKeyShortcutsEnabled(true)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-21T05:00:00.000Z'))
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('T jumps to today and arrows page by the view step', () => {
    const { shiftAnchor, setAnchorDate } = renderNav()
    fireEvent.keyDown(document.body, { key: 't' })
    expect(setAnchorDate).toHaveBeenCalledWith('2026-08-21')
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(shiftAnchor).toHaveBeenNthCalledWith(1, 7)
    expect(shiftAnchor).toHaveBeenNthCalledWith(2, -7)
  })

  it('does nothing when single-key shortcuts are switched off', () => {
    const { shiftAnchor, setAnchorDate } = renderNav()
    setSingleKeyShortcutsEnabled(false)
    fireEvent.keyDown(document.body, { key: 't' })
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(setAnchorDate).not.toHaveBeenCalled()
    expect(shiftAnchor).not.toHaveBeenCalled()
  })

  it('does nothing while a dialog is open or a field has focus', () => {
    const { setAnchorDate } = renderNav()
    fireEvent.keyDown(screen.getByTestId('planner-date-jump'), { key: 't' })
    expect(setAnchorDate).not.toHaveBeenCalled()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    fireEvent.keyDown(document.body, { key: 't' })
    dialog.remove()
    expect(setAnchorDate).not.toHaveBeenCalled()
  })

  it('pages from the shown date for a link that keeps ?date (Cmd+K on the planner)', () => {
    renderNav('/workshop/planner?date=2026-09-15&view=week&action=planner.next')
    expect(screen.getByTestId('search')).toHaveTextContent('date=2026-09-22')
    expect(screen.getByTestId('search')).not.toHaveTextContent('action=')
  })

  it('runs the Cmd+K link ?action=planner.previous: one day back, action removed from the URL', () => {
    renderNav('/workshop/planner?action=planner.previous', 'day')
    expect(screen.getByTestId('search')).toHaveTextContent('?date=2026-08-24')
  })
})
