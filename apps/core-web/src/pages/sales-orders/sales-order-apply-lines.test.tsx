import { act, renderHook } from '@testing-library/react'
import { useFieldArray, useForm } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applySalesOrderLines } from './sales-order-apply-lines'
import type { SalesOrderForm, SalesOrderItemForm } from './sales-order-form'

const line = (id: string | undefined, description: string, price = 10): SalesOrderItemForm => ({
  ...(id ? { order_item_id: id } : {}),
  description,
  quantity: 1,
  unit_price: price,
})

function apply(current: SalesOrderItemForm[], next: SalesOrderItemForm[]) {
  const { result } = renderHook(() => {
    const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: 'c', notes: '', items: current } })
    return { form, rows: useFieldArray({ control: form.control, name: 'items' }) }
  })
  const keys = () => result.current.rows.fields.map((field) => field.id)
  const before = keys()
  act(() => applySalesOrderLines(result.current.form, result.current.rows, next))
  return { items: result.current.form.getValues('items'), before, after: keys() }
}

const current = [line('a', 'Scheibe'), line('b', 'Klotz'), line(undefined, 'Öl')]

describe('applySalesOrderLines (AUT-3355)', () => {
  it('updates, inserts and removes rows while the others keep their row', () => {
    const next = [line('b', 'Klotz', 55), line('c', 'Filter'), current[2]]
    const { items, before, after } = apply(current, next)

    expect(items).toEqual(next)
    expect([after[0], after[2]]).toEqual([before[1], before[2]])
    expect(before).not.toContain(after[1])
  })

  it('moves a line the other person removed and the user kept, with its row', () => {
    const next = [current[1], current[2], line(undefined, 'Scheibe', 90)]
    const { items, before, after } = apply(current, next)

    expect(items).toEqual(next)
    expect(after).toEqual([before[1], before[2], before[0]])
  })

  it('gives a new row its stored id and tells same-named lines apart by id', () => {
    const next = [line('a', 'Scheibe'), line('b', 'Klotz'), line('n', 'Öl'), line('m', 'Öl', 12)]
    const { items, before, after } = apply(current, next)

    expect(items).toEqual(next)
    expect(after.slice(0, 3)).toEqual(before)
  })

  it.each([
    ['typed on', true, [3, 3]],
    ['left alone', false, [0, 3]],
  ])('selects a value that arrived in the focused field, not one the user %s before the next frame', async (_name, typed, selection) => {
    const input = document.body.appendChild(document.createElement('input'))
    input.value = '9'
    input.focus()
    apply(current, current)

    // Either way the field shows another text before the frame; only typing raises an input event.
    input.value = '9,,'
    input.setSelectionRange(3, 3)
    if (typed) input.dispatchEvent(new Event('input'))
    await new Promise((resolve) => requestAnimationFrame(resolve))

    expect([input.selectionStart, input.selectionEnd]).toEqual(selection)
    input.remove()
  })
})

describe('applySalesOrderLines and the cursor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  /** Applies lines while `description` has the cursor and returns the step that runs in the next frame. */
  function applyWhileInDescription() {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
    const [description, quantity] = [document.createElement('input'), document.createElement('input')]
    document.body.append(description, quantity)
    description.focus()
    apply(current, [line('a', 'Scheibe'), line('b', 'Klotz'), line('n', 'Öl')])
    return { description, quantity, nextFrame: () => frames.forEach((frame) => frame(0)) }
  }

  it('stays in the field the user went to before the next frame', () => {
    const { quantity, nextFrame } = applyWhileInDescription()
    quantity.focus()
    nextFrame()
    expect(document.activeElement).toBe(quantity)
  })

  it('returns to the field when moving its row dropped the focus', () => {
    const { description, nextFrame } = applyWhileInDescription()
    description.blur()
    nextFrame()
    expect(document.activeElement).toBe(description)
  })
})
