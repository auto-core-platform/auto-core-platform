import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import {
  useAccountingProfiles,
  useLegalEntities,
  type AccountingProfileRecord,
  type LegalEntityRecord,
} from '@/api/site-admin'
import {
  copyMappingsActionId,
  createCopyAccountingMappingsActions,
} from '@/features/actions/accounting-profile-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { hasCopyableMappings } from './accounting-mapping-copy'

const NONE = {}

/** Offers to take over the mappings of another company of the same tenant and country. */
export function CopyAccountingMappings({
  entity,
  onCopy,
}: {
  entity: LegalEntityRecord
  onCopy: (source: AccountingProfileRecord) => void
}) {
  const { t } = useTranslation('settings')
  const access = useAccess()
  const { data: entities } = useLegalEntities()
  const candidates = (entities ?? []).filter(
    (other) =>
      other.id !== entity.id && other.tenant_id === entity.tenant_id && other.country_iso === entity.country_iso,
  )
  const profiles = useAccountingProfiles(candidates.map((other) => other.id))
  const sources = candidates.flatMap((other, index) => {
    const profile = profiles[index]?.data
    return profile && hasCopyableMappings(profile) ? [{ id: other.id, name: other.name, profile }] : []
  })
  const copy = useStableRun((sourceId: string) => {
    const source = sources.find((candidate) => candidate.id === sourceId)
    if (source) onCopy(source.profile)
  })
  // A string, so the palette entry is only published again when the offered companies change.
  const sourcesKey = JSON.stringify(sources.map(({ id, name }) => ({ id, name })))
  const definitions = useMemo(
    () =>
      createCopyAccountingMappingsActions(
        t,
        (JSON.parse(sourcesKey) as { id: string; name: string }[]).map(({ id, name }) => ({
          id,
          name,
          copy: () => copy(id),
        })),
      ),
    [t, sourcesKey, copy],
  )
  usePublishPageActions(definitions, NONE, NONE, access)

  return sources.length === 0 ? null : (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {sources.map((source) => (
        <RegistryActionByIdButton
          key={source.id}
          definitions={definitions}
          actionId={copyMappingsActionId(source.id)}
          record={NONE}
          runContext={NONE}
          access={access}
          className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
        />
      ))}
    </div>
  )
}
