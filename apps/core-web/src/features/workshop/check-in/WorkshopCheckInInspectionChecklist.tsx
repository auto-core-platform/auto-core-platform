import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  WorkshopTaskInspectionChecklistView,
  type InspectionChecklistViewLabels,
} from '@/components/workshop/WorkshopTaskInspectionChecklistView'
import {
  useUpdateWorkshopCheckInInspection,
  useWorkshopCheckIn,
  useWorkshopCheckInInspection,
  workshopCheckInKeys,
  type WorkshopCheckIn,
} from '@/api/workshop-check-in'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { resolveWorkshopCheckInErrorCode } from './check-in-errors'
import { useEffect, useMemo } from 'react'

type Props = {
  orderId: string
  /** Called after a stale-revision (409) save, once the record has been refreshed. */
  onRevisionConflict?: () => void
  /** Reveals the required error on every open item (after a blocked "Weiter"). */
  showRequiredErrors?: boolean
}

export function WorkshopCheckInInspectionChecklist({ orderId, onRevisionConflict, showRequiredErrors }: Props) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])

  const checklistLabels = useMemo<InspectionChecklistViewLabels>(
    () => ({
      sectionAriaLabel: t('checkIn.inspection.sectionLabel'),
      passButton: t('checkIn.inspection.pass'),
      failButton: t('checkIn.inspection.fail'),
      passAllButton: t('checkIn.inspection.passAll'),
      passAriaLabel: (label) => t('checkIn.inspection.passAria', { label }),
      failAriaLabel: (label) => t('checkIn.inspection.failAria', { label }),
      noteAriaLabel: (label) => t('checkIn.inspection.noteFor', { label }),
      requiredError: t('checkIn.inspection.requiredError'),
    }),
    [t],
  )

  const checkInQuery = useWorkshopCheckIn(orderId)
  const inspectionQuery = useWorkshopCheckInInspection(
    orderId,
    Boolean(checkInQuery.data?.inspection_id),
  )
  const updateInspection = useUpdateWorkshopCheckInInspection()

  if (checkInQuery.isError || inspectionQuery.isError) {
    return (
      <p className="text-sm text-destructive">
        {t('checkIn.inspection.loadError')}
      </p>
    )
  }

  const checkIn = checkInQuery.data
  if (!checkIn?.inspection_id || !inspectionQuery.data) {
    return null
  }

  const readOnly = checkIn.status === 'COMPLETED'

  const saveItems = async (items: Array<{ id: string; passed?: boolean; notes?: string }>) => {
    const cached = queryClient.getQueryData<WorkshopCheckIn | null>(
      workshopCheckInKeys.record(orderId),
    )
    const revision = cached?.revision ?? checkIn.revision
    try {
      await updateInspection.mutateAsync({ orderId, expectedRevision: revision, items })
    } catch (error) {
      if (resolveWorkshopCheckInErrorCode(error) === 'CHECK_IN_CONFLICT') {
        await Promise.all([checkInQuery.refetch(), inspectionQuery.refetch()])
        onRevisionConflict?.()
        return
      }
      toast.error(t('checkIn.inspection.saveError'))
    }
  }

  return (
    <WorkshopTaskInspectionChecklistView
      checklist={inspectionQuery.data}
      labels={checklistLabels}
      readOnly={readOnly}
      touchFriendly
      autoFocusFirst
      showRequiredErrors={showRequiredErrors}
      saving={updateInspection.isPending}
      onPassAll={(itemIds) => saveItems(itemIds.map((id) => ({ id, passed: true })))}
      onSave={(itemId, values) =>
        saveItems([
          {
            id: itemId,
            ...(values.passed !== undefined && { passed: values.passed }),
            ...(values.notes !== undefined && { notes: values.notes }),
          },
        ])
      }
    />
  )
}
