import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateFinanceSettings } from '@/api/useFinance'
import { getErrorMessage } from '@/lib/error-utils'

/** A finance setting that is saved the moment it is picked, with the usual toasts. */
export function useSaveFinanceSetting() {
  const { t } = useTranslation('settings')
  const update = useUpdateFinanceSettings()
  const save = async (data: Parameters<typeof update.mutateAsync>[0]) => {
    try {
      await update.mutateAsync(data)
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }
  return { save, isPending: update.isPending }
}
