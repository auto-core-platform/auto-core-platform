import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'

const VEHICLE_VIN_DUPLICATE_CODE = 'VEHICLE_VIN_DUPLICATE'

export type ExistingVehicleRef = { id: string; label: string }

/** The same-tenant vehicle a refused write names (409 VEHICLE_VIN_DUPLICATE), or null for any other error. */
export function parseVinDuplicate(error: unknown): ExistingVehicleRef | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== VEHICLE_VIN_DUPLICATE_CODE) return null
  const id = normalized.params.existingVehicleId
  if (!id) return null
  return { id, label: normalized.params.existingVehicleLabel ?? '' }
}

/** Link to the vehicle that already holds the VIN. */
export function ExistingVehicleLink({ vehicleId, className }: { vehicleId: string; className?: string }) {
  const { t } = useTranslation('vehicles')
  return (
    <Link
      to={`/vehicles/${vehicleId}`}
      className={`font-medium underline underline-offset-2 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center ${className ?? ''}`}
      data-testid="vehicle-vin-existing-link"
    >
      {t('dialog.openExisting')}
    </Link>
  )
}

/** Text at the VIN field: whose VIN it is, with a link to that vehicle. */
export function VinDuplicateNotice({ error }: { error: unknown }) {
  const existing = parseVinDuplicate(error)
  if (!existing) return null
  return (
    <span data-testid="vehicle-vin-duplicate">
      {getErrorMessage(error)} <ExistingVehicleLink vehicleId={existing.id} />
    </span>
  )
}

/** InlineEdit hook: the VIN field shows the notice for a taken VIN; any other refusal stays with the toast. */
export function describeVinSaveError(error: unknown) {
  return parseVinDuplicate(error) ? <VinDuplicateNotice error={error} /> : null
}
