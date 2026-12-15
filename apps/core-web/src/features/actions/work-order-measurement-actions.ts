import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Upload } from 'lucide-react'

import { canImportWorkshopMeasurement } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderMeasurementRecord = {
  id: string
}

export type WorkOrderMeasurementPageHandlers = {
  openImport?: () => void
}

export type WorkOrderMeasurementActionContext = {
  navigate: NavigateFunction
  page?: WorkOrderMeasurementPageHandlers
}

export type WorkOrderMeasurementActionDefinition = EntityActionDefinition<
  WorkOrderMeasurementRecord,
  WorkOrderMeasurementActionContext
>

export function createWorkOrderMeasurementActions(
  t: TFunction<'workshop'>,
): WorkOrderMeasurementActionDefinition[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderImportMeasurement,
      kind: 'dialog',
      label: t('measurementsSection.import'),
      icon: Upload,
      isAllowed: canImportWorkshopMeasurement,
      isEnabled: (record) => Boolean(record.id),
      run: (record, context) => {
        if (context.page?.openImport) {
          context.page.openImport()
          return
        }
        context.navigate(
          buildActionDialogHref(
            workOrderDetailPath(record.id),
            ENTITY_ACTION_IDS.workOrderImportMeasurement,
          ),
        )
      },
    },
  ]
}
