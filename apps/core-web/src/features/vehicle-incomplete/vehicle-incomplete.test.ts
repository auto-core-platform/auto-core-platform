import { describe, expect, it } from 'vitest'
import { formatMakeModel, joinLabelParts } from './vehicle-incomplete'

describe('formatMakeModel', () => {
  it.each([
    ['Skoda', 'Octavia', 'Skoda Octavia'],
    ['Skoda', 'SKODA Octavia', 'SKODA Octavia'],
    ['Skoda', 'Skoda', 'Skoda'],
    ['MG', 'MGB', 'MG MGB'],
    ['Skoda', null, 'Skoda'],
    [null, ' Octavia ', 'Octavia'],
    [undefined, undefined, ''],
  ])('%s + %s is "%s"', (make, model, label) => {
    expect(formatMakeModel(make, model)).toBe(label)
  })
})

describe('joinLabelParts', () => {
  it('skips empty parts so no separator dangles', () => {
    expect(joinLabelParts(['Erika Neumann', '', 'W-777 EN'])).toBe('Erika Neumann · W-777 EN')
    expect(joinLabelParts(['', null, undefined, '  ', 'W-777 EN'])).toBe('W-777 EN')
  })

  it('joins all parts when present', () => {
    expect(joinLabelParts(['Erika Neumann', '2019 Skoda Octavia', 'W-777 EN'])).toBe(
      'Erika Neumann · 2019 Skoda Octavia · W-777 EN',
    )
  })
})
