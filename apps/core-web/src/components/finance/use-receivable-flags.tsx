import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useSaveReceivableFlag, type ReceivableFlagInput } from '@/api/receivable-flag'
import type { ReceivableRow } from '@/api/receivables'
import { createReceivableFlagActions, mayFlagReceivables } from '@/features/actions/receivable-flag-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { getErrorMessage } from '@/lib/error-utils'
import { ReceivableFlagDialog } from './receivable-flag-dialog'

/**
 * Marking open items: the row button's callback (absent without the right), the dialog and the Cmd+K entries. The
 * dialog is rendered outside the table, so its clicks never reach a row.
 */
export function useReceivableFlags(rows: readonly ReceivableRow[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const save = useSaveReceivableFlag()
  const [editing, setEditing] = useState<ReceivableRow | null>(null)

  const submit = async (row: ReceivableRow, input: ReceivableFlagInput | null) => {
    try {
      await save.mutateAsync({ invoiceId: row.id, input })
      toast.success(t(input ? 'receivables.flag.saved' : 'receivables.flag.cleared'))
      setEditing(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('receivables.flag.saveFailed')))
    }
  }

  const openFlag = useStableRun((row: ReceivableRow) => setEditing(row))
  const clearFlag = useStableRun((row: ReceivableRow) => void submit(row, null))
  const definitions = useMemo(() => createReceivableFlagActions(t), [t])
  const record = useMemo(() => ({ rows }), [rows])
  const context = useMemo(() => ({ openFlag, clearFlag }), [openFlag, clearFlag])
  usePublishPageActions(definitions, record, context, access)

  return {
    onFlag: mayFlagReceivables(access) ? openFlag : undefined,
    dialog: editing ? (
      <ReceivableFlagDialog
        row={editing}
        isSaving={save.isPending}
        onSave={(input) => void submit(editing, input)}
        onClear={() => void submit(editing, null)}
        onClose={() => setEditing(null)}
      />
    ) : null,
  }
}
