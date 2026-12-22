import { describe, expect, it } from 'vitest'

import { completeDateText } from './date-text'

const today = new Date(2026, 5, 15)

describe('completeDateText (AUT-3256)', () => {
  it.each([
    ['01.12.26', '01.12.2026'],
    ['1.12.26', '01.12.2026'],
    ['1.2.2026', '01.02.2026'],
    ['1.12.', '01.12.2026'],
    ['1.12', '01.12.2026'],
    ['31.11.26', '31.11.2026'],
    ['01.12.46', '01.12.2046'],
    ['01.12.47', '01.12.1947'],
    ['3.5.85', '03.05.1985'],
  ])('completes %s to %s', (text, expected) => {
    expect(completeDateText(text, today)).toBe(expected)
  })

  it.each(['', '12', '12.', '1.12.2', '1.12.202', 'abc'])('leaves "%s" as typed', (text) => {
    expect(completeDateText(text, today)).toBe(text)
  })
})
