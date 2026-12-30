import { Flag, FlagOff } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can, type Access } from '@/access/access'
import type { ReceivableRow } from '@/api/receivables'
import { ENTITY_ACTION_IDS as ids, type EntityActionChild, type EntityActionDefinition } from './entity-action'

export const mayFlagReceivables = (access: Access) => can(access, 'finance.dunning.block.update')

type Rows = { rows: readonly ReceivableRow[] }
export type ReceivableFlagContext = { openFlag: (row: ReceivableRow) => void; clearFlag: (row: ReceivableRow) => void }

/** Cmd+K entries of the list: one child per loaded row, running what the row button and the dialog run. */
export function createReceivableFlagActions(t: TFunction<'finance'>): EntityActionDefinition<Rows, ReceivableFlagContext>[] {
  const perRow = (
    id: string,
    label: string,
    icon: typeof Flag,
    applies: (row: ReceivableRow) => boolean,
    run: (row: ReceivableRow, context: ReceivableFlagContext) => void,
  ): EntityActionDefinition<Rows, ReceivableFlagContext> => ({
    id,
    kind: 'run',
    label,
    icon,
    isAllowed: mayFlagReceivables,
    isEnabled: (record) => record.rows.some(applies),
    children: (record) =>
      record.rows.filter(applies).map(
        (row) =>
          ({
            id: `${id}.${row.id.replaceAll('-', '')}`,
            label: `${row.invoiceNumber ?? t('receivables.draftNumber')} · ${row.customerName}`,
            run: (_record, context) => run(row, context),
          }) as EntityActionChild<Rows, ReceivableFlagContext>,
      ),
    run: () => undefined,
  })
  return [
    perRow(ids.receivableSetFlag, t('receivables.flag.set'), Flag, () => true, (row, context) => context.openFlag(row)),
    perRow(ids.receivableClearFlag, t('receivables.flag.clear'), FlagOff, (row) => Boolean(row.flag), (row, context) => context.clearFlag(row)),
  ]
}
