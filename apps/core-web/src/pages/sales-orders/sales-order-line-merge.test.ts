import { describe, expect, it } from 'vitest'
import type { SalesOrderItemForm } from './sales-order-form'
import { adoptLostSave, mergeSalesOrderLines, sameSalesOrderLines } from './sales-order-line-merge'

const line = (id: string | undefined, description: string, price: number, quantity = 1): SalesOrderItemForm => ({
  ...(id ? { order_item_id: id } : {}),
  description,
  quantity,
  unit_price: price,
})

const base = [line('a', 'Scheibe', 100), line('b', 'Klotz', 50)]

describe('mergeSalesOrderLines (AUT-3355)', () => {
  it('keeps the line and price the other person added or changed, and the own edit', () => {
    const mine = [line('a', 'Scheibe', 90), base[1]]
    const theirs = [base[0], line('b', 'Klotz', 55), line('c', 'Filter', 12)]

    expect(mergeSalesOrderLines(base, mine, theirs)).toEqual({
      items: [line('a', 'Scheibe', 90), line('b', 'Klotz', 55), line('c', 'Filter', 12)],
      notes: [],
    })
  })

  it('merges different fields of one line without a note', () => {
    const mine = [line('a', 'Scheibe', 100, 3), base[1]]
    const theirs = [line('a', 'Scheibe', 120), base[1]]

    expect(mergeSalesOrderLines(base, mine, theirs).items[0]).toEqual(line('a', 'Scheibe', 120, 3))
  })

  it('keeps the own value of a field both changed and reports theirs', () => {
    const merged = mergeSalesOrderLines(base, [line('a', 'Scheibe', 90), base[1]], [line('a', 'Scheibe', 111), base[1]])

    expect(merged.items[0].unit_price).toBe(90)
    expect(merged.notes).toEqual([{ kind: 'changed', line: 'Scheibe', theirs: line('a', 'Scheibe', 111), fields: ['price'] }])
  })

  it('keeps own new lines and drops lines only one side removed', () => {
    const merged = mergeSalesOrderLines(base, [base[0], line(undefined, 'Öl', 9)], [base[1]])

    expect(merged).toEqual({ items: [line(undefined, 'Öl', 9)], notes: [] })
  })

  it('keeps a line removed by one side when the other edited it', () => {
    const removedByThem = mergeSalesOrderLines(base, [line('a', 'Scheibe', 90), base[1]], [base[1]])
    expect(removedByThem.items).toEqual([base[1], line(undefined, 'Scheibe', 90)])
    expect(removedByThem.notes).toEqual([{ kind: 'removed', line: 'Scheibe' }])

    const removedByMe = mergeSalesOrderLines(base, [base[1]], [line('a', 'Scheibe', 111), base[1]])
    expect(removedByMe.items).toEqual([line('a', 'Scheibe', 111), base[1]])
    expect(removedByMe.notes).toEqual([{ kind: 'kept', line: 'Scheibe' }])
  })

  it('compares discounts and numbers by value', () => {
    const stored: SalesOrderItemForm = { ...base[0], line_discount_type: 'PERCENTAGE', line_discount_value: '10' }

    expect(sameSalesOrderLines([stored], [{ ...stored, line_discount_value: 10 }])).toBe(true)
    expect(sameSalesOrderLines([stored], [base[0]])).toBe(false)
    expect(sameSalesOrderLines(base, [base[1], base[0]])).toBe(false)
  })
})

describe('adoptLostSave (AUT-3355)', () => {
  const added = line(undefined, 'BMW Filter', 12)
  const stored: SalesOrderItemForm = { ...line('c', 'BMW Filter', 12), tax_rate: 20 }
  const merge = (mine: SalesOrderItemForm[], theirs: SalesOrderItemForm[]) => {
    const adopted = adoptLostSave(base, [[...base, added]], mine, theirs)
    return { ...adopted, ...mergeSalesOrderLines(adopted.base, adopted.mine, theirs) }
  }

  it('own new line already stored, response lost → one line', () => {
    const theirs = [...base, stored]
    const merged = merge([...base, added], theirs)

    expect(merged.items).toEqual(theirs)
    expect(merged.notes).toEqual([])
    expect(sameSalesOrderLines(merged.base, theirs)).toBe(true)
  })

  it('keeps one line next to the other person’s change, with a later own edit', () => {
    const merged = merge([...base, line(undefined, 'BMW Filter', 15)], [line('a', 'Scheibe', 111), base[1], stored])

    expect(merged.items).toEqual([line('a', 'Scheibe', 111), base[1], { ...line('c', 'BMW Filter', 15), tax_rate: 20 }])
    expect(merged.notes).toEqual([])
  })

  it('does not bring back the new line the user removed afterwards', () => {
    expect(merge([...base], [...base, stored]).items).toEqual(base)
  })

  it('changes nothing when the lost save never arrived', () => {
    const mine = [line('a', 'Scheibe', 90), base[1], added]

    expect(adoptLostSave(base, [mine], mine, base)).toEqual({ base, mine })
  })
})

describe('labor lines (AUT-4369)', () => {
  it('does not treat a free line and a labor line with the same values as the same line', () => {
    const line = { order_item_id: 'i1', description: 'Felge', quantity: 1, unit_price: 90 }
    expect(sameSalesOrderLines([line], [{ ...line, is_labor: true }])).toBe(false)
  })
})
