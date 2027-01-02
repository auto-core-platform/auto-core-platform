import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { toastSaved } from './cleared-fields'

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

const cleared = [
  { key: 'flotte', label: 'Flottennummer', label_en: 'Fleet number' },
  { key: 'platz', label: 'Stellplatz', label_en: null },
]

describe('toastSaved (AUT-4284: after a change of owner the message names the cleared fields)', () => {
  afterEach(async () => {
    vi.mocked(toast.success).mockReset()
    await changeUiLanguage('de')
  })

  it.each([
    ['de', 'Geleerte Felder: Flottennummer, Stellplatz'],
    ['en', 'Cleared fields: Fleet number, Stellplatz'],
  ] as const)('names the fields in %s', async (language, description) => {
    await changeUiLanguage(language)
    toastSaved('Gespeichert', cleared)
    expect(toast.success).toHaveBeenCalledWith('Gespeichert', { description, duration: 10_000 })
  })

  it.each([undefined, []])('stays a plain message when nothing was cleared (%s)', (none) => {
    toastSaved('Gespeichert', none)
    expect(toast.success).toHaveBeenCalledWith('Gespeichert')
  })
})
