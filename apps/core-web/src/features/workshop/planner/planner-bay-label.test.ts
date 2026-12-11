import { describe, expect, it } from 'vitest'
import { bayKindLabel, plannerBayLabel } from './planner-bay-label'

const labels = { LIFT: 'Hebebühne', ALIGNMENT: 'Achsmessstand', WASH: 'Waschplatz' }

describe('planner bay label (AUT-2153)', () => {
  it('shows the kind next to the bay name', () => {
    const bay = { id: 'b1', name: 'Platz 3', kind: 'ALIGNMENT' }
    expect(plannerBayLabel(bay, 'inaktiv', bayKindLabel(bay, labels))).toBe('Platz 3 · Achsmessstand')
  })

  it('keeps the plain name for the kind "other" and for older data without a kind', () => {
    expect(bayKindLabel({ id: 'b1', name: 'Platz 3', kind: 'OTHER' }, labels)).toBeUndefined()
    expect(plannerBayLabel({ id: 'b1', name: 'Platz 3' }, 'inaktiv', bayKindLabel({ id: 'b1', name: 'Platz 3' }, labels))).toBe(
      'Platz 3',
    )
  })

  it('marks an inactive bay after the kind', () => {
    const bay = { id: 'b1', name: 'Platz 3', kind: 'LIFT', isActive: false }
    expect(plannerBayLabel(bay, 'inaktiv', bayKindLabel(bay, labels))).toBe('Platz 3 · Hebebühne (inaktiv)')
  })
})
