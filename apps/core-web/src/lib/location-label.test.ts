import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n/init-i18n'
import { formatLocationLabel, nameContainsCode } from './location-label'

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

describe('nameContainsCode (AUT-2562)', () => {
  it('WHEN the name equals or contains the code as a whole token THEN it is true', () => {
    expect(nameContainsCode('VIE-TOTE-03', 'VIE-TOTE-03')).toBe(true)
    expect(nameContainsCode('Bereitstellungsbehälter VIE-TOTE-03', 'VIE-TOTE-03')).toBe(true)
  })

  it('WHEN the code is only part of another token THEN it is false', () => {
    expect(nameContainsCode('Regal A12', 'A1')).toBe(false)
    expect(nameContainsCode('Hauptlager', 'WH-1')).toBe(false)
  })
})
