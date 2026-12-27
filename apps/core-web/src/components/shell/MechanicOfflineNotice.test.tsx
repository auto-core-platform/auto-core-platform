import { act, cleanup, render, screen } from '@testing-library/react'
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

describe('MechanicOfflineNotice (AUT-3198)', () => {
  it('shows the German notice as soon as the network drops and removes it on reconnect', async () => {
    await changeUiLanguage('de')
    render(<MechanicOfflineNotice />)
    expect(screen.queryByRole('status')).toBeNull()

    setOnline(false)
    expect(screen.getByRole('status')).toHaveTextContent('Keine Verbindung – Notizen und Fotos werden nachgesendet')

    setOnline(true)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the English notice', async () => {
    await changeUiLanguage('en')
    render(<MechanicOfflineNotice />)

    setOnline(false)

    expect(screen.getByRole('status')).toHaveTextContent('No connection – notes and photos are sent later')
  })
})
