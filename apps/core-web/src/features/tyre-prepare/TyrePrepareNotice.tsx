import { useTranslation } from 'react-i18next'

import type { TyrePrepareList } from '@/api/tyre-prepare'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorCode } from '@/lib/error-utils'
import { cn } from '@/lib/utils'

import { neededPrepareItems } from './tyre-prepare-model'

function Notice({ text, error = false }: { text: string; error?: boolean }) {
  return (
    <p role={error ? 'alert' : 'status'} className={cn('rounded-md border p-4 text-sm', error && 'text-destructive')}>
      {text}
    </p>
  )
}

/** Loading, error (incl. 422 no working day), too-many and empty state of the list. */
export function TyrePrepareNotice({ data, isLoading, error }: { data: TyrePrepareList | undefined; isLoading: boolean; error: unknown }) {
  const { t } = useTranslation('inventory')
  if (isLoading) return <Skeleton className="h-40 w-full" />
  if (error) {
    const key = getErrorCode(error) === 'TYRE_PREPARE_NO_WORKING_DAY' ? 'noWorkingDay' : 'loadFailed'
    return <Notice error text={t(`tyreStorage.prepare.${key}`)} />
  }
  if (data?.state === 'TYRE_PREPARE_TOO_MANY') return <Notice text={t('tyreStorage.prepare.tooMany')} />
  if (data && neededPrepareItems(data.items).length === 0) return <Notice text={t('tyreStorage.prepare.empty')} />
  return null
}
