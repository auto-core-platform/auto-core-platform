import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n/init-i18n'
import { formatLocationLabel } from './location-label'

describe('formatLocationLabel (AUT-2563)', () => {
  it('WHEN the system transit location is shown in German THEN it reads "Unterwegs", not "In Transit"', async () => {
    await i18n.changeLanguage('de')
    const label = formatLocationLabel('TRANSIT', 'In Transit')
    expect(label).toBe('TRANSIT — Unterwegs')
    expect(label).not.toContain('In Transit')
  })

  it('WHEN an ordinary location is shown THEN the stored name is kept', async () => {
    await i18n.changeLanguage('de')
    expect(formatLocationLabel('F1', 'Fach 1')).toBe('F1 — Fach 1')
  })
})
