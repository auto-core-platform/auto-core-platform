import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePlannerBaySelection } from './usePlannerBaySelection'

const bays = [{ id: 'bay-wien' }]

describe('usePlannerBaySelection (AUT-3823)', () => {
  it('reports a bay of another site as unknown and not chosen until a real one is picked', () => {
    const { result } = renderHook(() => usePlannerBaySelection(bays, false))

    act(() => result.current.setBayId('bay-graz'))
    expect(result.current).toMatchObject({ bayId: '', unknownBay: true })

    act(() => result.current.setBayId('bay-wien'))
    expect(result.current).toMatchObject({ bayId: 'bay-wien', unknownBay: false })
  })

  it('judges no bay while the bays are still loading', () => {
    const { result } = renderHook(() => usePlannerBaySelection([], true))

    act(() => result.current.setBayId('bay-graz'))

    expect(result.current).toMatchObject({ bayId: 'bay-graz', unknownBay: false })
  })
})
