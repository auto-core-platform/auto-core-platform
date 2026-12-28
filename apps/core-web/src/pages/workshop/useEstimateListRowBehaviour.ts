import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { canOpenEstimate } from '@/features/actions/action-role-predicates'
import {
  createEstimateRowActions,
  getEstimateRowHref,
  type EstimateListRow,
  type EstimateRowActionContext,
} from '@/features/actions/estimate-row-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useRegistryRowBehaviour } from '@/features/actions/use-registry-row-behaviour'
import { useRegistryRowShortcuts } from '@/features/shortcuts/use-registry-row-shortcuts'

/** Row click, link, context menu and `o` shortcut of the estimates list, all from the registry. */
export function useEstimateListRowBehaviour(
  records: EstimateListRow[],
  { onFollowUp, onDiscard, onCopy }: Pick<EstimateRowActionContext, 'onFollowUp' | 'onDiscard' | 'onCopy'>,
) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useActionAccess()

  const definitions = useMemo(() => createEstimateRowActions(t), [t])
  const runContext = useMemo(
    () => ({ navigate, onFollowUp, onDiscard, onCopy }),
    [navigate, onFollowUp, onDiscard, onCopy],
  )

  const tableBehaviour = useMemo(
    () => ({
      getRowHref: (row: EstimateListRow) => (canOpenEstimate(access) ? getEstimateRowHref(row) : undefined),
      getRowAccessibleName: (row: EstimateListRow) =>
        t('estimateList.rowAria', { number: row.estimate_number, version: row.version }),
      onRowClick: (row: EstimateListRow) => {
        if (canOpenEstimate(access)) navigate(getEstimateRowHref(row))
      },
    }),
    [navigate, access, t],
  )

  useRegistryRowShortcuts({ access, definitions, runContext, records })

  return useRegistryRowBehaviour({ access, definitions, runContext, tableBehaviour })
}
