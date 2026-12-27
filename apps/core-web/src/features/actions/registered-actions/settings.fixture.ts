import type { TFunction } from 'i18next'

import { createCopyAccountingMappingsActions } from '../accounting-profile-actions'
import { createAccountingExportWithdrawAction } from '../accounting-export-actions'
import {
  createAutosignConnectionActions,
  createAutosignFailedRequestActions,
  createAutosignPageActions,
} from '../autosign-connection-actions'
import {
  createAutosignPrivacyPageActions,
  createAutosignPrivacyVersionActions,
} from '../autosign-privacy-actions'
import { createReplaceFooterAction } from '../document-branding-actions'
import { createEInvoiceActivationAction, createEInvoiceDocumentActions } from '../e-invoice-actions'
import { createFinancePeriodUnlockAction } from '../finance-period-unlock-actions'
import { createImportJobRowActions } from '../import-job-row-actions'
import { createPlatformTenantMemberActions } from '../platform-tenant-member-actions'
import { createWorkshopHolidayRowActions } from '../workshop-holiday-row-actions'
import { createStorageLocationPrintLabelAction } from '../storage-location-actions'

const tSettings = ((key: string) => key) as TFunction<'settings'>
const tPlatform = ((key: string) => key) as TFunction<'platform'>

export const registeredSettingsActions = () => [
  ...createAutosignConnectionActions(tSettings),
  ...createAutosignFailedRequestActions(tSettings),
  ...createAutosignPageActions(tSettings),
  ...createAutosignPrivacyPageActions(tSettings),
  ...createAutosignPrivacyVersionActions(tSettings),
  createEInvoiceActivationAction(((key: string) => key) as TFunction<'common'>),
  ...Object.values(createEInvoiceDocumentActions(((key: string) => key) as TFunction<'common'>, 'invoices')),
  ...Object.values(createEInvoiceDocumentActions(((key: string) => key) as TFunction<'common'>, 'credit-notes')),
  createFinancePeriodUnlockAction(tSettings),
  createAccountingExportWithdrawAction(tSettings),
  createReplaceFooterAction(tSettings),
  ...createImportJobRowActions(tSettings),
  ...Object.values(createPlatformTenantMemberActions(tPlatform)),
  ...createWorkshopHolidayRowActions(tSettings),
  createStorageLocationPrintLabelAction(tSettings),
  ...createCopyAccountingMappingsActions(tSettings, []),
]
