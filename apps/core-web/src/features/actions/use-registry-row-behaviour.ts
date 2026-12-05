import type { Access } from '@/access/access'
import { useMemo } from 'react'

import type { DataTableRowBehaviour } from '@/components/data-table/data-table-row-behaviour'
import {
  type EntityActionDefinition,
  toDataTableContextActions,
} from './entity-action'

type RegistryRowBehaviourArgs<TRecord extends object, TRunContext> = {
  access: Access
  definitions: EntityActionDefinition<TRecord, TRunContext>[]
  runContext: TRunContext
  tableBehaviour?: Omit<DataTableRowBehaviour<TRecord>, 'getRowContextActions'>
}

export function useRegistryRowBehaviour<TRecord extends object, TRunContext>(
  args: RegistryRowBehaviourArgs<TRecord, TRunContext>,
): DataTableRowBehaviour<TRecord> {
  const { access, definitions, runContext, tableBehaviour } = args

  return useMemo(
    () => ({
      ...tableBehaviour,
      getRowContextActions: (row) =>
        toDataTableContextActions(definitions, access, row, runContext),
    }),
    [definitions, access, runContext, tableBehaviour],
  )
}
