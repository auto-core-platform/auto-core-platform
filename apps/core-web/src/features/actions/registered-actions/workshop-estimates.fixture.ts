import type { TFunction } from 'i18next'

import { createEstimateListActions, createEstimateRowActions } from '../estimate-row-actions'
import { createEstimateSignatureActions } from '../estimate-signature-actions'
import { createWorkOrderEstimateActions } from '../work-order-estimate-actions'

const t = ((key: string) => key) as TFunction<'workshop'>

export const registeredWorkshopEstimatesActions = () => [
  ...Object.values(createEstimateListActions(t)),
  ...createEstimateRowActions(t),
  ...createEstimateSignatureActions(t, (orderId) => `/workshop/${orderId}`),
  ...createWorkOrderEstimateActions(t),
]
