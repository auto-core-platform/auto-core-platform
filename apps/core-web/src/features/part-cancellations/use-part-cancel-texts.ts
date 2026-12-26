import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createPartCancelActions } from '@/features/actions/part-cancel-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'

/** The texts live in the finance namespace; job and sales pages do not load it by themselves. */
export function usePartCancelTexts() {
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
    void ensureNamespaceLoaded('inventory')
  }, [])
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createPartCancelActions(t), [t])
  return { t, actions }
}
