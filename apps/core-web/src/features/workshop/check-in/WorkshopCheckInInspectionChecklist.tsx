import { useContext, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WorkshopTaskInspectionChecklistView,
  type InspectionChecklistViewLabels,
} from '@/components/workshop/WorkshopTaskInspectionChecklistView'
import { useWorkshopCheckIn, useWorkshopCheckInInspection } from '@/api/workshop-check-in'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { withChecklistAnswers } from './check-in-checklist'
import { CheckInChecklistContext } from './useCheckInChecklistSync'

type Props = {
  orderId: string
  /** Reveals the required error on every open item (after a blocked "Weiter"). */
  showRequiredErrors?: boolean
}

export function WorkshopCheckInInspectionChecklist({ orderId, showRequiredErrors }: Props) {
  const { t } = useTranslation('workshop')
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
  const checklist = useContext(CheckInChecklistContext)

  // A failed reload keeps the list: it may hold a note that is typed but not saved.
  if (checkInQuery.isError || (inspectionQuery.isError && !inspectionQuery.data)) {
    return (
      <p className="text-sm text-destructive">
        {t('checkIn.inspection.loadError')}
      </p>
    )
  }

  const checkIn = checkInQuery.data
  if (!checkIn?.inspection_id || !inspectionQuery.data || !checklist) {
    return null
  }

  const readOnly = checkIn.status === 'COMPLETED'
  const items = withChecklistAnswers(inspectionQuery.data.items, checklist.answers)
  const saveItems = (answered: Array<{ id: string; passed?: boolean; notes?: string }>) =>
    checklist.save(answered, inspectionQuery.data.items)

  return (
    <WorkshopTaskInspectionChecklistView
      checklist={{ ...inspectionQuery.data, items }}
      labels={checklistLabels}
      readOnly={readOnly}
      touchFriendly
      autoFocusFirst
      showRequiredErrors={showRequiredErrors}
      saving={checklist.saving}
      onPassAll={(itemIds) => saveItems(itemIds.map((id) => ({ id, passed: true })))}
      onSave={async (itemId, values) => {
        await saveItems([
          {
            id: itemId,
            ...(values.passed !== undefined && { passed: values.passed }),
            ...(values.notes !== undefined && { notes: values.notes }),
          },
        ])
        return checklist.settled(itemId)
      }}
    />
  )
}
