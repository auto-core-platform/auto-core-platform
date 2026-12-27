import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { PageLoader } from '@/components/ui/PageLoader'
import { getErrorStatus } from '@/lib/error-utils'

type LoadQuery = { isError?: boolean; isLoading?: boolean; error?: unknown; refetch?: () => unknown }

export type LeaveLoadArea = 'team' | 'pending' | 'own'

type LeaveLoadStateProps = {
  area: LeaveLoadArea
  /** Every query the area needs; a retry refetches the failed ones. */
  queries: LoadQuery[]
  /** Show a loader while a query still loads (areas without a skeleton of their own). */
  withLoader?: boolean
  /** A 403 is no load failure: the account simply has no own leave (no employee record). */
  ignoreForbidden?: boolean
  children?: ReactNode
}

/** Error with retry instead of an area that would otherwise read as "nothing there". */
export function LeaveLoadState({ area, queries, withLoader, ignoreForbidden, children }: LeaveLoadStateProps) {
  const { t } = useTranslation('hr')
  const failed = queries.filter((query) => query.isError && !(ignoreForbidden && getErrorStatus(query.error) === 403))

  if (failed.length > 0) {
    return (
      <Alert variant='destructive' data-testid={`leave-load-error-${area}`}>
        <AlertTitle>{t(`leave.loadError.${area}`)}</AlertTitle>
        <AlertDescription className='flex flex-col items-start'>
          <Button
            type='button'
            variant='outline'
            className='min-h-11'
            data-action-exempt='ui-state'
            onClick={() => failed.forEach((query) => void query.refetch?.())}
          >
            {t('leave.mechanic.retry')}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
  return withLoader && queries.some((query) => query.isLoading) ? <PageLoader /> : <>{children}</>
}
