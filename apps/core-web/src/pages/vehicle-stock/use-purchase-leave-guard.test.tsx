import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import { guardedNavigation } from '@/lib/navigation-guard'
import { PurchaseLeaveDialog } from './use-purchase-leave-guard'

function Harness({ active, reason }: { active: boolean; reason?: string }) {
  const guard = useAutoSaveLeaveGuard({
    flush: async () => true,
    hasPendingSave: () => false,
    saveFailed: false,
    isInputInvalid: () => active,
  })
  return (
    <div>
      <a href="/elsewhere">internal</a>
      <a href="/elsewhere" target="_blank">
        blank
      </a>
      <a href="https://example.org/x">external</a>
      <a href={window.location.pathname}>same</a>
      <button onClick={() => guardedNavigation(() => document.body.setAttribute('data-left', 'yes'))}>back</button>
      <PurchaseLeaveDialog open={guard.dialogOpen} reason={reason} onCancel={guard.cancel} onDiscard={guard.discard} />
    </div>
  )
}

function renderGuard(active: boolean, reason?: string) {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="*" element={<Harness active={active} reason={reason} />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PurchaseLeaveDialog with the autosave leave guard', () => {
  it('names the reason a save was refused', async () => {
    renderGuard(true, 'Price is not allowed')
    fireEvent.click(screen.getByText('internal'))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('Price is not allowed')
  })

  it('asks before an internal link while active, and Stay closes the dialog', async () => {
    renderGuard(true)
    fireEvent.click(screen.getByText('internal'))
    expect(await screen.findByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Hier bleiben|Stay|purchase.leave.stay/ }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it.each([
    ['external link', () => fireEvent.click(screen.getByText('external'))],
    ['new-tab link', () => fireEvent.click(screen.getByText('blank'))],
    ['modified click', () => fireEvent.click(screen.getByText('internal'), { ctrlKey: true })],
    ['right click', () => fireEvent.click(screen.getByText('internal'), { button: 2 })],
    ['link to the current page', () => fireEvent.click(screen.getByText('same'))],
  ])('does not ask for a %s', (_name, act) => {
    renderGuard(true)
    act()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('does not ask while inactive and runs the navigation at once', () => {
    renderGuard(false)
    fireEvent.click(screen.getByText('internal'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByText('back'))
    expect(document.body.getAttribute('data-left')).toBe('yes')
  })

  it('runs a button navigation only after Discard while active', async () => {
    document.body.removeAttribute('data-left')
    renderGuard(true)
    fireEvent.click(screen.getByText('back'))
    expect(document.body.getAttribute('data-left')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /Verlassen|Leave|purchase.leave.discard/ }))
    expect(document.body.getAttribute('data-left')).toBe('yes')
  })
})
