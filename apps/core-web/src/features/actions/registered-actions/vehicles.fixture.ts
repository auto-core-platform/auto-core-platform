import type { TFunction } from 'i18next'

import {
  createPickerlExportAction,
  createVehicleInspectionActions,
  createVehiclePageActions,
  createVehiclePartyEndAction,
} from '../customer-vehicle-page-actions'
import { createHuAuConvertAction } from '../hu-au-actions'
import {
  createOpenCampaignsBulkActions,
  createOpenCampaignsFollowUpAction,
  createOpenCampaignsPagerActions,
  createOpenCampaignsPlanningActions,
  createOpenCampaignsResetAction,
  createVehicleNoticeActions,
} from '../vehicle-notice-actions'
import {
  createGewaehrleistungCallReasonAction,
  createGewaehrleistungFollowUpAction,
  createVehiclePickerlContactAction,
  createVehiclePickerlHideAction,
  createVehiclePickerlUnhideAction,
  createVehicleRowActions,
} from '../vehicle-row-actions'
import { createOldPayerActions } from '../old-payer-actions'

const t = ((key: string) => key) as TFunction<'vehicles'>

export const registeredVehiclesActions = () => [
  createGewaehrleistungCallReasonAction(t),
  createGewaehrleistungFollowUpAction(t),
  ...Object.values(createOpenCampaignsBulkActions(t)),
  ...Object.values(createOpenCampaignsPagerActions(t)),
  ...Object.values(createOpenCampaignsPlanningActions(t)),
  createOpenCampaignsResetAction(t),
  createOpenCampaignsFollowUpAction(t),
  createPickerlExportAction(t),
  createHuAuConvertAction(t),
  ...Object.values(createOldPayerActions(t)),
  ...Object.values(createVehicleInspectionActions(t)),
  ...Object.values(createVehicleNoticeActions(t)),
  ...Object.values(createVehiclePageActions(t)),
  createVehiclePartyEndAction(t),
  createVehiclePickerlContactAction(t),
  createVehiclePickerlHideAction(t),
  createVehiclePickerlUnhideAction(t),
  ...createVehicleRowActions(t),
]
