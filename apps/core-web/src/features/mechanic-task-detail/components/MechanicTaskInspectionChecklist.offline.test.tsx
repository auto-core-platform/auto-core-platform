import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { mechanicQueueKeys } from '@/api/mechanic'
import { changeUiLanguage } from '@/lib/i18n'
import { MechanicTaskInspectionChecklist } from './MechanicTaskInspectionChecklist'
import { UnsentInputGuard } from './UnsentInputGuard'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const checklist = {
  id: 'inspection-1',
  title: '§57a',
  items: [{ id: 'item-1', label_snapshot: 'Beleuchtung', passed: null, notes: null }],
}

function Page() {
  const [waiting, setWaiting] = useState(false)
  return (
    <>
      <MechanicTaskInspectionChecklist taskId="task-1" onWaitingChange={setWaiting} />
      <UnsentInputGuard fileCount={0} checklistWaiting={waiting} noteState="idle" />
    </>
  )
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(mechanicQueueKeys.taskChecklist('task-1'), checklist)
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  act(() => {
    onlineManager.setOnline(online)
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
}

/** True when the browser would ask before reloading. */
function reloadAsks() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

const noteField = () => screen.getByRole('textbox', { name: /Beleuchtung/ })

beforeEach(async () => {
  await changeUiLanguage('de')
  vi.mocked(fetchWithAuth).mockResolvedValue(new Response(JSON.stringify(checklist), { status: 200 }))
})

afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('MechanicTaskInspectionChecklist without network (AUT-3198)', () => {
  it('shows a saved note as waiting, warns before a reload and sends it on reconnect', async () => {
    renderPage()
    expect(reloadAsks()).toBe(false)
    setOnline(false)

    fireEvent.change(noteField(), { target: { value: 'Blinker defekt' } })
    fireEvent.blur(noteField())

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Wartet auf Verbindung'))
    expect(noteField()).toHaveValue('Blinker defekt')
    expect(reloadAsks()).toBe(true)
    expect(fetchWithAuth).not.toHaveBeenCalled()

    setOnline(true)

    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenCalledWith(
        '/api/mechanic/tasks/task-1/checklist',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ items: [{ id: 'item-1', notes: 'Blinker defekt' }] }) }),
      ),
    )
    await waitFor(() => expect(reloadAsks()).toBe(false))
  })

  it('warns before a reload while a note is typed offline but not saved yet', () => {
    renderPage()
    setOnline(false)

    fireEvent.change(noteField(), { target: { value: 'Blinker' } })

    expect(reloadAsks()).toBe(true)
  })

  it('warns while a verdict tapped offline is held', async () => {
    renderPage()
    setOnline(false)

    fireEvent.click(screen.getByRole('button', { name: /Beleuchtung.*OK|OK.*Beleuchtung/ }))

    await waitFor(() => expect(reloadAsks()).toBe(true))
  })
})
