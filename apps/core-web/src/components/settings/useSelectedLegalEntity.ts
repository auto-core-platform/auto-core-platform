import * as React from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import type { LegalEntityRecord } from '@/api/site-admin'

import {
  getLegalEntityPath,
  parseLegalEntitySection,
  type LegalEntitySection,
} from './legal-entity-sections'

/** Selected legal entity and section come from the URL; a missing or unknown id replaces the URL with the first entity. */
export function useSelectedLegalEntity(entities: LegalEntityRecord[] | undefined) {
  const navigate = useNavigate()
  const { entityId, entitySection } = useParams<{ entityId?: string; entitySection?: string }>()
  const section = parseLegalEntitySection(entitySection)
  const [selectedEntity, setSelectedEntity] = React.useState<LegalEntityRecord | null>(null)

  const openEntity = React.useCallback(
    (id: string, nextSection: LegalEntitySection, replace = false) =>
      navigate(getLegalEntityPath(id, nextSection), { replace }),
    [navigate],
  )

  React.useEffect(() => {
    if (!entities?.length) return
    if (entityId && selectedEntity?.id === entityId) return
    if (!entities.some((entity) => entity.id === entityId)) {
      openEntity(entities[0].id, section, true)
    }
  }, [entities, openEntity, section, selectedEntity?.id, entityId])

  React.useEffect(() => {
    const next = entities?.find((entity) => entity.id === entityId) ?? null
    if (next) {
      setSelectedEntity(next)
    }
  }, [entities, entityId])

  return { selectedEntityId: entityId, section, selectedEntity, setSelectedEntity, openEntity }
}
