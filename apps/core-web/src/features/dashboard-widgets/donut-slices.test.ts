import { describe, expect, it } from 'vitest'
import { buildDonutSlices } from './donut-slices'

const groups = (...values: number[]) => values.map((value, index) => ({ raw: `v${index}`, name: `Wert ${index}`, value }))
const build = (...values: number[]) => buildDonutSlices(groups(...values), (count) => `Weitere (${count})`)

describe('donut slices (AUT-2864)', () => {
  it('WHEN there are 30 values THEN the largest five stay and 25 are summed as "Weitere (25)"', () => {
    const slices = build(...Array.from({ length: 30 }, (_, index) => index + 1))
    expect(slices.map((slice) => slice.name)).toEqual(['Wert 29', 'Wert 28', 'Wert 27', 'Wert 26', 'Wert 25', 'Weitere (25)'])
    expect(slices.at(-1)?.value).toBe(325)
    expect(slices.at(-1)?.rest).toHaveLength(25)
  })

  it('WHEN there are six values THEN all stay and nothing is summed', () => {
    const slices = build(6, 5, 4, 3, 2, 1)
    expect(slices).toHaveLength(6)
    expect(slices.some((slice) => slice.rest)).toBe(false)
  })

  it('WHEN nothing has to be summed THEN the given order stays', () => {
    expect(build(1, 14, 60, 2).map((slice) => slice.value)).toEqual([1, 14, 60, 2])
  })

  it.each([1, 6, 7, 30])('WHEN there are %i values THEN no colour appears twice', (count) => {
    const colors = build(...Array.from({ length: count }, () => 1)).map((slice) => slice.color)
    expect(new Set(colors).size).toBe(colors.length)
  })

  it('WHEN there are no values THEN there is no slice', () => {
    expect(build()).toEqual([])
  })
})
