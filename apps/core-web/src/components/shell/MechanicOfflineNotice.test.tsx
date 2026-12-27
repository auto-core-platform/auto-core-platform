import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { MechanicOfflineNotice } from './MechanicOfflineNotice'

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  act(() => void window.dispatchEvent(new Event(online ? 'online' : 'offline')))
}

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await changeUiLanguage('de')
})

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MechanicOfflineNotice />
    </MemoryRouter>,
  )

describe('MechanicOfflineNotice (AUT-3198)', () => {
  it.each([
    ['de', 'Keine Verbindung – Notizen und Fotos werden nachgesendet', 'Keine Verbindung'],
    ['en', 'No connection – notes and photos are sent later', 'No connection'],
  ] as const)('promises later sending only on the task page (%s)', async (language, onTask, elsewhere) => {
    await changeUiLanguage(language)
    renderAt('/mechanic/tasks/task-1')
    expect(screen.queryByRole('status')).toBeNull()

    setOnline(false)
    expect(screen.getByRole('status').textContent).toBe(onTask)
    setOnline(true)
    expect(screen.queryByRole('status')).toBeNull()

    cleanup()
    renderAt('/mechanic/queue')
    setOnline(false)
    expect(screen.getByRole('status').textContent).toBe(elsewhere)
  })
})
