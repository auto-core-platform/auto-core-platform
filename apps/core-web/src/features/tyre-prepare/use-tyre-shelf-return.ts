import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { tyrePrepareKeys, untickPreparation, type TyreShelfReturn } from '@/api/tyre-prepare'
import { tyreStorageKeys } from '@/api/tyre-storage'
import { getErrorStatus } from '@/lib/error-utils'

/** "Erledigt" of "Zurück ins Regal" (AUT-4198): no undo, the wheels are physically back. */
export function useTyreShelfReturn() {
  const { t } = useTranslation('inventory')
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationKey: ['tyre-prepare', 'return-to-shelf'],
    mutationFn: (entry: TyreShelfReturn) => untickPreparation(entry, entry.preparedAt, true),
    onSuccess: () => toast(t('tyreStorage.prepare.returnSaved')),
    onError: (error) => toast.error(t(getErrorStatus(error) === 409 ? 'tyreStorage.prepare.conflict' : 'tyreStorage.prepare.failed')),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: tyrePrepareKeys.all }),
        queryClient.invalidateQueries({ queryKey: tyreStorageKeys.all }),
      ]),
  })

  return {
    done: (entry: TyreShelfReturn) => {
      if (!mutation.isPending) mutation.mutate(entry)
    },
    pendingSetId: mutation.isPending ? mutation.variables.tyreSetId : null,
  }
}
