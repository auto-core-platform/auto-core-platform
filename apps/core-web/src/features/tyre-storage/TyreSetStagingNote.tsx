import { useTranslation } from 'react-i18next'

import type { TyreSet } from '@/api/tyre-storage'
import { formatDateTime } from '@/lib/format'

/** AUT-4198: a prepared set is not in its bin; once put back, the set keeps when. */
export function TyreSetStagingNote({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation('inventory')
  if (tyreSet.status !== 'IN_STORAGE') return null
  if (tyreSet.preparedSince) {
    return (
      <p className="font-semibold" data-testid="tyre-set-prepared-since">
        {t('tyreStorage.detail.preparedSince', { value: formatDateTime(tyreSet.preparedSince) })}
      </p>
    )
  }
  if (!tyreSet.returnedToShelfAt) return null
  return (
    <p className="text-muted-foreground">
      {t('tyreStorage.detail.returnedToShelf', { value: formatDateTime(tyreSet.returnedToShelfAt) })}
    </p>
  )
}
