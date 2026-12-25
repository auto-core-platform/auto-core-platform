import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'

/** The counter texts live in the sales namespace, which other areas (purchasing) load only on demand. */
export function useCounterTexts() {
  useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  return useTranslation('sales')
}
