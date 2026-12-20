import type { TFunction } from 'i18next'
import { toast } from 'sonner'

import type {
  EmployeeWorkScheduleDay,
  EmployeeWorkScheduleVersion,
  useCreateWorkSchedule,
  useDeleteWorkSchedule,
  useUpdateWorkSchedule,
} from '@/api/hr'
import { getErrorMessage } from '@/lib/error-utils'

type VersionDraft = {
  /** Set while a planned version is corrected; a new version is created otherwise. */
  editingVersionId: string | null
  effectiveFrom: string
  siteId: string
  days: EmployeeWorkScheduleDay[]
}

/** Saves the version panel: corrects a planned version or creates a new one. True when the server stored it. */
export async function saveScheduleVersion(
  draft: VersionDraft,
  mutations: {
    create: ReturnType<typeof useCreateWorkSchedule>['mutateAsync']
    update: ReturnType<typeof useUpdateWorkSchedule>['mutateAsync']
  },
  t: TFunction<'hr'>,
): Promise<boolean> {
  const { editingVersionId, ...data } = draft
  try {
    if (editingVersionId) {
      await mutations.update({ scheduleId: editingVersionId, data })
      toast.success(t('workSchedule.toast.versionUpdated'))
    } else {
      await mutations.create(data)
      toast.success(t('workSchedule.toast.versionCreated'))
    }
    return true
  } catch (error) {
    const fallback = editingVersionId ? 'workSchedule.toast.updateFailed' : 'workSchedule.toast.createFailed'
    toast.error(getErrorMessage(error, t(fallback)))
    return false
  }
}

/** Deletes a planned version. The server names a blocking date in its error (DE/EN). True when it is gone. */
export async function deleteScheduleVersion(
  version: EmployeeWorkScheduleVersion,
  deleteSchedule: ReturnType<typeof useDeleteWorkSchedule>['mutateAsync'],
  t: TFunction<'hr'>,
): Promise<boolean> {
  try {
    await deleteSchedule(version.id)
    toast.success(t('workSchedule.toast.deleted'))
    return true
  } catch (error) {
    toast.error(getErrorMessage(error, t('workSchedule.toast.deleteFailed')))
    return false
  }
}

export function versionSaveLabel(t: TFunction<'hr'>, saving: boolean, editing: boolean): string {
  if (saving) return t(editing ? 'workSchedule.saving' : 'workSchedule.creating')
  return t(editing ? 'workSchedule.saveVersion' : 'workSchedule.createVersion')
}
