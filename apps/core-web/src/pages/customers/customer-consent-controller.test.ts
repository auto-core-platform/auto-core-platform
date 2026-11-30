import { describe, expect, it } from 'vitest'
import {
  extractAccessibleLegalEntities,
  resolveConsentControllerSelection,
} from './customer-consent-controller'

const LE_A = { id: 'le-a', name: 'Autohaus Nord GmbH' }
const LE_B = { id: 'le-b', name: 'Autohaus Süd GmbH' }

describe('resolveConsentControllerSelection (AUT-1103)', () => {
  it('returns the single LE without selector on a 1-LE tenant', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A],
      activeSiteLegalEntityId: LE_A.id,
      existingStateLegalEntityIds: [],
    })
    expect(result.controllerLegalEntityId).toBe(LE_A.id)
    expect(result.showSelector).toBe(false)
  })

  it('defaults to the active site LE without selector on a 2-LE tenant when customer has no prior state', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A, LE_B],
      activeSiteLegalEntityId: LE_B.id,
      existingStateLegalEntityIds: [],
    })
    expect(result.controllerLegalEntityId).toBe(LE_B.id)
    expect(result.showSelector).toBe(false)
  })

  it('does not show selector when customer has 1 existing state matching the active site LE', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A, LE_B],
      activeSiteLegalEntityId: LE_A.id,
      existingStateLegalEntityIds: [LE_A.id],
    })
    expect(result.controllerLegalEntityId).toBe(LE_A.id)
    expect(result.showSelector).toBe(false)
  })

  it('uses the customer single existing state LE when it differs from the active site LE and shows selector', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A, LE_B],
      activeSiteLegalEntityId: LE_A.id,
      existingStateLegalEntityIds: [LE_B.id],
    })
    expect(result.controllerLegalEntityId).toBe(LE_B.id)
    expect(result.showSelector).toBe(true)
    expect(result.options).toEqual([LE_A, LE_B])
  })

  it('shows selector and defaults to active site LE when customer has state under 2 LEs', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A, LE_B],
      activeSiteLegalEntityId: LE_B.id,
      existingStateLegalEntityIds: [LE_A.id, LE_B.id],
    })
    expect(result.controllerLegalEntityId).toBe(LE_B.id)
    expect(result.showSelector).toBe(true)
  })

  it('honors explicit user selection over default', () => {
    const result = resolveConsentControllerSelection({
      accessibleLegalEntities: [LE_A, LE_B],
      activeSiteLegalEntityId: LE_B.id,
      existingStateLegalEntityIds: [LE_A.id, LE_B.id],
      selectedLegalEntityId: LE_A.id,
    })
    expect(result.controllerLegalEntityId).toBe(LE_A.id)
    expect(result.showSelector).toBe(true)
  })

  it('extracts unique accessible LEs and active site LE from user sites', () => {
    const extracted = extractAccessibleLegalEntities(
      [
        { id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: LE_A.id, legalEntityName: LE_A.name },
        { id: 'site-2', code: 'S2', name: 'Site 2', legalEntityId: LE_A.id, legalEntityName: LE_A.name },
        { id: 'site-3', code: 'S3', name: 'Site 3', legalEntityId: LE_B.id, legalEntityName: LE_B.name },
      ],
      'site-3',
    )
    expect(extracted.accessibleLegalEntities).toEqual([LE_A, LE_B])
    expect(extracted.activeSiteLegalEntityId).toBe(LE_B.id)
  })
})
