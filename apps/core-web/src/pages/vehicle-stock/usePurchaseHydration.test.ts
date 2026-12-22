import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePurchaseHydration } from './usePurchaseHydration'

type Purchase = { id: string; status: string; color: string }
const draft = (color: string, status = 'DRAFT', id = 'purchase-1'): Purchase => ({ id, status, color })

function setup() {
  const filled: string[] = []
  const hydrate = (purchase: Purchase) => {
    filled.push(purchase.color)
    return purchase.color
  }
  const hook = renderHook(
    ({ existing, form }: { existing: Purchase | undefined; form: string }) => usePurchaseHydration(existing, form, hydrate),
    { initialProps: { existing: undefined as Purchase | undefined, form: '' } },
  )
  return { ...hook, filled }
}

describe('usePurchaseHydration', () => {
  it('follows the server while the form is untouched and keeps typed input of a draft', () => {
    const { rerender, filled } = setup()
    rerender({ existing: draft('Rot'), form: '' })
    rerender({ existing: draft('Blau'), form: 'Rot' })
    rerender({ existing: draft('Rot'), form: 'Blau metallic' })
    expect(filled).toEqual(['Rot', 'Blau'])
  })

  it('takes the stored values of a booked purchase and of another purchase', () => {
    const { rerender, filled } = setup()
    rerender({ existing: draft('Rot'), form: '' })
    rerender({ existing: draft('Grün', 'RECEIVED'), form: 'typed' })
    rerender({ existing: draft('Weiß', 'DRAFT', 'purchase-2'), form: 'typed' })
    expect(filled).toEqual(['Rot', 'Grün', 'Weiß'])
  })

  it('never fills in a purchase the page created itself', () => {
    const { result, rerender, filled } = setup()
    result.current('purchase-1')
    rerender({ existing: draft('R'), form: 'Rot' })
    expect(filled).toEqual([])
  })
})
