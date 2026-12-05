import { useEffect, useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { toDataTableContextActions, type EntityActionDefinition } from './entity-action'

/** Shared set-up of the finance lists whose rows open a detail page and offer a registry delete in the context menu. */
export function useFinanceRemovableList<TRecord extends { id: string }, TContext, TActions>(
  createActions: (t: TFunction<'finance'>) => TActions & { remove: EntityActionDefinition<TRecord, TContext> },
  detailBasePath: string,
) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const navigate = useNavigate()
  const access = useAccess()
  const listActions = useMemo(() => createActions(t), [createActions, t])
  const rowBehaviourFor = (runContext: TContext) => ({
    onRowClick: (row: TRecord) => navigate(`${detailBasePath}/${row.id}`),
    getRowContextActions: (row: TRecord) =>
      toDataTableContextActions([listActions.remove], access, row, runContext),
  })
  return { t, access, listActions, rowBehaviourFor }
}
