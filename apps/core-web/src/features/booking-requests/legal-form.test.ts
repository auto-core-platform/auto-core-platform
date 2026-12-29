import { describe, expect, it } from 'vitest'

import { hasLegalForm } from './legal-form'

describe('hasLegalForm (AUT-3808)', () => {
  it.each([
    'Elektro Huber GmbH',
    'Elektro Huber gmbh',
    'Huber Ges.m.b.H.',
    'Voestalpine AG',
    'Huber KG',
    'Huber OG',
    'Huber e.U.',
    'Huber GmbH & Co KG',
    'Huber GmbH&Co.KG',
    'Smith Ltd',
    'Smith Ltd.',
  ])('finds the legal form in "%s"', (name) => {
    expect(hasLegalForm(name)).toBe(true)
  })

  it.each(['Agnes Kager', 'Erika Muster', 'Ogris Kogler', 'A.G. Smith', 'Susi Og', ''])('finds none in "%s"', (name) => {
    expect(hasLegalForm(name)).toBe(false)
  })
})
