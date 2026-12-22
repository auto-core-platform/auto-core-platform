import * as React from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import type { LegalEntityRecord } from '@/api/site-admin'

import {
  getLegalEntityPath,
  parseLegalEntitySection,
  type LegalEntitySection,
} from './legal-entity-sections'

/** Selected legal entity and section come from the URL; a missing or unknown id replaces the URL with the `?entity=` link target or the first entity. */
export function useSelectedLegalEntity(
  entities: LegalEntityRecord[] | undefined,
  initialEntityId: string | null = null,
) {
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
      const target = entities.find((entity) => entity.id === initialEntityId) ?? entities[0]
      openEntity(target.id, section, true)
    }
  }, [entities, initialEntityId, openEntity, section, selectedEntity?.id, entityId])

  React.useEffect(() => {
    const next = entities?.find((entity) => entity.id === entityId) ?? null
    if (next) {
      setSelectedEntity(next)
    }
  }, [entities, entityId])

  /** A save that ran as the page was left must not switch back to the entity it belongs to. */
  const updateSelectedEntity = React.useCallback((saved: LegalEntityRecord) => {
    setSelectedEntity((current) => (current && current.id !== saved.id ? current : saved))
  }, [])

  return { selectedEntityId: entityId, section, selectedEntity, setSelectedEntity, updateSelectedEntity, openEntity }
}
