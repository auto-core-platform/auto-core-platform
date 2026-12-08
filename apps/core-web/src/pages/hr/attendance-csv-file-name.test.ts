import { describe, expect, it } from 'vitest'

import { getAttendanceCsvFileName } from './attendance-csv-file-name'

describe('getAttendanceCsvFileName', () => {
  it('names employee and day', () => {
    expect(getAttendanceCsvFileName('Thomas Brunner', '2026-12-05')).toBe('anwesenheit_thomas-brunner_2026-12-05.csv')
  })

  it('transliterates umlauts and strips accents', () => {
    expect(getAttendanceCsvFileName('Jürgen Müller-Ößl', '2026-12-05')).toBe('anwesenheit_juergen-mueller-oessl_2026-12-05.csv')
    expect(getAttendanceCsvFileName('José Núñez', '2026-12-05')).toBe('anwesenheit_jose-nunez_2026-12-05.csv')
  })

  it('falls back when the name is missing', () => {
    expect(getAttendanceCsvFileName(undefined, '2026-12-05')).toBe('anwesenheit_mitarbeiter_2026-12-05.csv')
  })
})
