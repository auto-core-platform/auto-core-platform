import type * as React from 'react'
import { Printer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

/** Only active bins are labelled: the bin picker a scan goes into does not list inactive ones. */
export const hasBinLabel = (location: StorageLocation) => location.type === 'bin' && location.is_active !== false

/** Buttons of one row in the storage location tree: the bin label, then whatever the reader may also do. */
export function LocationRowActions({
  location,
  onPrintLabel,
  children,
}: {
  location: StorageLocation
  onPrintLabel: (location: StorageLocation) => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="ml-auto flex shrink-0 opacity-0 transition-opacity pointer-coarse:opacity-100 hover-capable:group-hover:opacity-100 focus-within:opacity-100">
      {hasBinLabel(location) ? (
        <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('storageLocations.printAria', { name: location.name, code: location.code })}
          data-action-id={ENTITY_ACTION_IDS.storageLocationPrintLabel}
          onClick={(event) => {
            event.stopPropagation()
            onPrintLabel(location)
          }}
        >
          <Printer className="h-4 w-4" />
        </Button>
      ) : null}
      {children}
    </div>
  )
}
