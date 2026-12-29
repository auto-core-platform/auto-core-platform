import { useTranslation } from 'react-i18next'

/** Why saving waits: a damage photo is still being processed. */
export function usePhotoPendingReason(photoPending: boolean): string | null {
  const { t } = useTranslation('workshop')
  return photoPending ? t('loaner.damage.photoPending') : null
}
