import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'

/** Also shown on workshop and sales pages, whose routes do not load the finance namespace or the unit names. */
export function useCancellationTexts() {
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
    void ensureNamespaceLoaded('inventory')
  }, [])
  return useTranslation('finance')
}
