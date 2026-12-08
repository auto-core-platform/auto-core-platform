import { describe, expect, it } from 'vitest'

import { getAttendanceCsvFileName } from './attendance-csv-file-name'

describe('getAttendanceCsvFileName', () => {
  it('names employee and day', () => {
    expect(getAttendanceCsvFileName('Thomas Brunner', '2026-12-05')).toBe('anwesenheit_thomas-brunner_2026-12-05.csv')
  })

  it.each([
    ['Jürgen Müller-Ößl', 'anwesenheit_juergen-mueller-oessl_2026-12-05.csv'],
    ['JÜRGEN ÄÖ', 'anwesenheit_juergen-aeoe_2026-12-05.csv'],
    ['José Núñez', 'anwesenheit_jose-nunez_2026-12-05.csv'],
  ])('transliterates umlauts and strips accents of %s', (name, expected) => {
    expect(getAttendanceCsvFileName(name, '2026-12-05')).toBe(expected)
  })

  it('falls back when the name is missing', () => {
    expect(getAttendanceCsvFileName(undefined, '2026-12-05')).toBe('anwesenheit_mitarbeiter_2026-12-05.csv')
  })
})
