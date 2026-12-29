import type { TFunction } from 'i18next'

import {
  createAddCheckInAddendumAction,
  createCheckInPhotoRemoveAction,
  createCompleteCheckInAction,
  createConfirmCheckInOdometerAction,
  createEmailCheckInProtocolAction,
  createPrintCheckInProtocolAction,
  createRemoveRejectedCheckInPhotosAction,
  createRetryCheckInCreateAction,
  createRetryCheckInUploadsAction,
  createRetryCheckInPhotoSelectionAction,
} from '../page-control-actions'

const t = ((key: string) => key) as TFunction<'workshop'>

export const registeredWorkshopCheckInActions = () => [
  createAddCheckInAddendumAction(t),
  createCheckInPhotoRemoveAction(t),
  createCompleteCheckInAction(t),
  createConfirmCheckInOdometerAction(t),
  createEmailCheckInProtocolAction(t),
  createPrintCheckInProtocolAction(t),
  createRemoveRejectedCheckInPhotosAction(t),
  createRetryCheckInCreateAction(t),
  createRetryCheckInUploadsAction(t),
  createRetryCheckInPhotoSelectionAction(t),
]
