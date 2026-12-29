import { describe, expect, it } from 'vitest'
import { activeOptionIndex, lineOptions, partMeant, pickedPart, wasReplaced, type LineHits } from './line-suggestion-options'

const part = (id: string, supplierPartNumber: string) => ({ id, supplierPartNumber }) as LineHits['parts'][number]
const labor = (id: string) => ({ id }) as LineHits['labor'][number]
const hits = (over: Partial<LineHits>): LineHits => ({ labor: [], parts: [], fees: [], ...over })

describe('lineOptions', () => {
  it('offers a number as a part first when nothing was found', () => {
    expect(lineOptions(hits({}), '04E115561H').map((option) => option.key)).toEqual(['free-PART', 'free-LABOR', 'free-FEE'])
  })

  it('offers words as labor first and keeps the hits on top', () => {
    const options = lineOptions(hits({ labor: [labor('a')], parts: [part('b', 'X')] }), 'Ölwechsel')
    expect(options.map((option) => option.key)).toEqual(['labor-a', 'part-b', 'free-LABOR', 'free-PART', 'free-FEE'])
  })
})

describe('the marked choice', () => {
  const found = hits({ labor: [labor('a')], parts: [part('b', 'AB-1234'), part('c', 'AB-12345')] })
  const options = lineOptions(found, 'AB1234')

  it('is the part with exactly this number', () => {
    expect(activeOptionIndex(options, null, partMeant('AB1234', found))).toBe(1)
  })

  it('follows the arrow keys', () => {
    expect(activeOptionIndex(options, 'part-c', partMeant('AB1234', found))).toBe(2)
  })

  it('is the first one when nothing is meant or the choice is gone', () => {
    expect(activeOptionIndex(options, null, partMeant('AB', found))).toBe(0)
    expect(activeOptionIndex(options, 'part-gone', null)).toBe(0)
  })
})

describe('wasReplaced', () => {
  it('sees the next scan typing over a returned text, not a correction of it', () => {
    expect(wasReplaced('AB1234', 'C')).toBe(true)
    expect(wasReplaced('AB1234', 'AB12345')).toBe(false)
    expect(wasReplaced('AB1234', '')).toBe(false)
    expect(wasReplaced(null, 'C')).toBe(false)
  })
})

describe('superseded numbers (AUT-4058)', () => {
  const current = { id: 'b', catalogItemId: 'b', supplierPartNumber: '06J-115-561-B', quantityOnHand: 25 }
  const old = (quantityOnHand: number) => ({
    id: 'c',
    catalogItemId: 'c',
    supplierPartNumber: '06J-115-403-C',
    quantityOnHand,
    supersededBy: { catalogItemId: 'b', supplierPartNumber: '06J-115-561-B', quantityOnHand: 25 },
  })
  const found = (quantityOnHand: number) => hits({ parts: [current, old(quantityOnHand)] as unknown as LineHits['parts'] })

  it('WHEN the old number is entered THEN Enter means the current part', () => {
    expect(partMeant('06J115403C', found(0))?.id).toBe('b')
    expect(partMeant('06J-115-403-C', found(3))?.id).toBe('b')
  })

  it('WHEN an old part without stock is picked THEN the current part is taken', () => {
    const options = lineOptions(found(0), 'x')
    expect(pickedPart(found(0).parts[1], options).id).toBe('b')
  })

  it('WHEN the old part still has stock THEN it stays selectable as itself', () => {
    const list = found(3)
    expect(pickedPart(list.parts[1], lineOptions(list, 'x')).id).toBe('c')
  })
})
