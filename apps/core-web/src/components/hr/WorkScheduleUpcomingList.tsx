import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { EmployeeWorkScheduleVersion } from '@/api/hr'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { formatIsoDateOnly } from '@/lib/format'

type WorkScheduleUpcomingListProps = {
  versions: EmployeeWorkScheduleVersion[]
  canEdit: boolean
  busy: boolean
  onEdit: (version: EmployeeWorkScheduleVersion) => void
  onDelete: (version: EmployeeWorkScheduleVersion) => void
}

/** Versions that have not started yet: they can still be edited or deleted (AUT-3042). */
export function WorkScheduleUpcomingList({ versions, canEdit, busy, onEdit, onDelete }: WorkScheduleUpcomingListProps) {
  const { t } = useTranslation('hr')
  const [deleting, setDeleting] = useState<EmployeeWorkScheduleVersion | null>(null)
  if (versions.length === 0) return null

  return (
    <div className='space-y-2' data-testid='schedule-upcoming-versions'>
      <p className='text-sm font-medium text-foreground'>{t('workSchedule.upcomingVersions')}</p>
      <ul className='space-y-2 text-sm'>
        {versions.map((version) => {
          const date = formatIsoDateOnly(version.effectiveFrom)
          return (
            <li key={version.id} className='flex flex-wrap items-center justify-between gap-2'>
              <span>{t('workSchedule.fromDate', { date })}</span>
              {canEdit ? (
                <span className='flex gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='min-h-11'
                    disabled={busy}
                    aria-label={t('workSchedule.editVersionAria', { date })}
                    onClick={() => onEdit(version)}
                  >
                    {t('workSchedule.editVersion')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='min-h-11'
                    disabled={busy}
                    aria-label={t('workSchedule.deleteVersionAria', { date })}
                    onClick={() => setDeleting(version)}
                  >
                    {t('workSchedule.deleteVersion')}
                  </Button>
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent data-testid='schedule-delete-dialog'>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('workSchedule.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('workSchedule.deleteDescription', { date: deleting ? formatIsoDateOnly(deleting.effectiveFrom) : '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('workSchedule.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && onDelete(deleting)}>
              {t('workSchedule.deleteVersion')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
