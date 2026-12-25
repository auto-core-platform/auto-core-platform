import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'

/**
 * The counter texts live in the sales namespace; unit names come from inventory and the vendor picker from finance.
 * No route of the sales order or of purchasing loads all three, so the counter parts ask for them.
 */
const NAMESPACES = ['sales', 'inventory', 'finance'] as const

export function useCounterTexts() {
  useEffect(() => {
    for (const namespace of NAMESPACES) void ensureNamespaceLoaded(namespace)
  }, [])
  return useTranslation('sales')
}
