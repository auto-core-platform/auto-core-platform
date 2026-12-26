import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import type { WarrantyFieldKey } from '@/api/warranty-brands'

export function useWarrantyFieldName() {
  const { t } = useTranslation('workshop')
  return useCallback((key: WarrantyFieldKey) => t(`warranty.field.${key}`), [t])
}
