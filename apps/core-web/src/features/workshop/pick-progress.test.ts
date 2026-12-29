import { describe, expect, it } from 'vitest'
import { workshopKeys } from '@/api/workshop'

describe('workshopKeys.pickShortages', () => {
  it('sits under the pick list key so pick and assignment invalidations refresh the badges', () => {
    expect(workshopKeys.pickShortages(['o1', 'o2']).slice(0, workshopKeys.pickList().length)).toEqual([
      ...workshopKeys.pickList(),
    ])
  })
})
