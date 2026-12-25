import { describe, expect, it } from 'vitest'
import { formatProblem, moveColumn, NEW_FORMAT } from './order-format-draft'

describe('order format draft', () => {
  it('moves columns in any order and stops at the ends', () => {
    const [part, quantity] = NEW_FORMAT.columns
    expect(moveColumn(NEW_FORMAT.columns, 1, -1)).toEqual([quantity, part])
    expect(moveColumn(NEW_FORMAT.columns, 0, -1)).toBe(NEW_FORMAT.columns)
  })

  it('names what is missing', () => {
    expect(formatProblem(' ', NEW_FORMAT)).toBe('name')
    expect(formatProblem('a', { ...NEW_FORMAT, columns: [] })).toBe('columns')
    expect(formatProblem('a', { ...NEW_FORMAT, columns: [{ field: 'fixed' }] })).toBe('text')
    expect(formatProblem('a', { ...NEW_FORMAT, fileType: 'FIXED' })).toBe('length')
    expect(formatProblem('a', NEW_FORMAT)).toBeNull()
  })
})
