import { useState } from 'react'
import { useAuthSession } from '@/api/auth-session'
import { useMySites, type MeSite } from '@/api/sites'

export type ConsentLegalEntityOption = {
  id: string
  name: string
}

export type ResolveConsentControllerInput = {
  accessibleLegalEntities: readonly ConsentLegalEntityOption[]
  activeSiteLegalEntityId?: string | null
  existingStateLegalEntityIds?: readonly string[]
  selectedLegalEntityId?: string | null
}

export type ResolveConsentControllerResult = {
  controllerLegalEntityId: string | undefined
  showSelector: boolean
  options: ConsentLegalEntityOption[]
}

export function extractAccessibleLegalEntities(
  sites: readonly MeSite[] | undefined,
  activeSiteId: string | null | undefined,
): {
  accessibleLegalEntities: ConsentLegalEntityOption[]
  activeSiteLegalEntityId: string | null
} {
  const byId = new Map<string, ConsentLegalEntityOption>()
  let activeSiteLegalEntityId: string | null = null

  for (const site of sites ?? []) {
    if (!byId.has(site.legalEntityId)) {
      byId.set(site.legalEntityId, {
        id: site.legalEntityId,
        name: site.legalEntityName ?? site.legalEntityId,
      })
    }
    if (activeSiteId && site.id === activeSiteId) {
      activeSiteLegalEntityId = site.legalEntityId
    }
  }

  return {
    accessibleLegalEntities: Array.from(byId.values()),
    activeSiteLegalEntityId,
  }
}

export function resolveConsentControllerSelection({
  accessibleLegalEntities,
  activeSiteLegalEntityId,
  existingStateLegalEntityIds = [],
  selectedLegalEntityId,
}: ResolveConsentControllerInput): ResolveConsentControllerResult {
  const accessibleIds = new Set(accessibleLegalEntities.map((le) => le.id))
  const existingAccessibleIds = Array.from(
    new Set(existingStateLegalEntityIds.filter((id) => accessibleIds.has(id))),
  )

  const defaultId = resolveDefaultControllerId(
    accessibleLegalEntities,
    accessibleIds,
    activeSiteLegalEntityId,
    existingAccessibleIds,
  )

  const showSelector =
    accessibleLegalEntities.length > 1 &&
    (existingAccessibleIds.length > 1 ||
      (existingAccessibleIds.length === 1 &&
        Boolean(activeSiteLegalEntityId) &&
        existingAccessibleIds[0] !== activeSiteLegalEntityId))

  const controllerLegalEntityId =
    selectedLegalEntityId && accessibleIds.has(selectedLegalEntityId)
      ? selectedLegalEntityId
      : defaultId

  return {
    controllerLegalEntityId,
    showSelector,
    options: [...accessibleLegalEntities],
  }
}

function resolveDefaultControllerId(
  accessibleLegalEntities: readonly ConsentLegalEntityOption[],
  accessibleIds: ReadonlySet<string>,
  activeSiteLegalEntityId: string | null | undefined,
  existingAccessibleIds: readonly string[],
): string | undefined {
  if (accessibleLegalEntities.length === 0) {
    return undefined
  }
  if (accessibleLegalEntities.length === 1) {
    return accessibleLegalEntities[0].id
  }
  if (existingAccessibleIds.length === 1) {
    return existingAccessibleIds[0]
  }
  if (activeSiteLegalEntityId && accessibleIds.has(activeSiteLegalEntityId)) {
    return activeSiteLegalEntityId
  }
  return existingAccessibleIds[0] ?? accessibleLegalEntities[0].id
}

export function useConsentControllerSelection(
  existingControllerLegalEntityIds?: readonly string[],
) {
  const [selectedLegalEntityId, setSelectedLegalEntityId] = useState<string | null>(null)
  const { data: session } = useAuthSession()
  const { data: mySites, isLoading: sitesLoading } = useMySites()
  const { accessibleLegalEntities, activeSiteLegalEntityId } = extractAccessibleLegalEntities(
    mySites,
    session?.activeSiteId,
  )
  const selection = resolveConsentControllerSelection({
    accessibleLegalEntities,
    activeSiteLegalEntityId,
    existingStateLegalEntityIds: existingControllerLegalEntityIds,
    selectedLegalEntityId,
  })

  return {
    ...selection,
    sitesLoading,
    setSelectedLegalEntityId,
  }
}
