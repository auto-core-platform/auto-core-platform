import type { TFunction } from 'i18next'
import { Download, FileText, Upload } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseContractRecord = { id: string; version?: number; ready?: boolean; signed?: boolean }

export type PurchaseContractContext = {
  create: () => void
  download: (version: number) => void
  pickSigned: () => void
  openSigned: () => void
}

type ContractAction = EntityActionDefinition<PurchaseContractRecord, PurchaseContractContext>

/** "Ankaufvertrag" of a vehicle purchase: print it, download a version, and keep the signed copy (AUT-4509). */
export function createPurchaseContractActions(
  t: TFunction<'vehicleStock'>,
): Record<'create' | 'download' | 'uploadSigned' | 'openSigned', ContractAction> {
  return {
    uploadSigned: {
      id: ENTITY_ACTION_IDS.vehiclePurchaseContractUploadSigned,
      kind: 'dialog',
      label: t('purchaseContract.signed.upload'),
      searchKeywords: 'ankaufvertrag unterschrieben hochladen signed contract upload',
      icon: Upload,
      isAllowed: (access) => can(access, 'vehicle_purchase.update'),
      isEnabled: () => true,
      run: (_record, { pickSigned }) => pickSigned(),
    },
    openSigned: {
      id: ENTITY_ACTION_IDS.vehiclePurchaseContractOpenSigned,
      kind: 'run',
      label: t('purchaseContract.signed.download'),
      searchKeywords: 'ankaufvertrag unterschrieben herunterladen signed contract download',
      icon: Download,
      isAllowed: (access) => can(access, 'vehicle_purchase.read'),
      isEnabled: (record) => record.signed === true,
      run: (_record, { openSigned }) => openSigned(),
    },
    create: {
      id: ENTITY_ACTION_IDS.vehiclePurchaseContractCreate,
      kind: 'run',
      label: t('purchaseContract.create'),
      searchKeywords: 'ankaufvertrag kaufvertrag drucken pdf purchase contract print',
      icon: FileText,
      isAllowed: (access) => can(access, 'vehicle_purchase.update'),
      isEnabled: (record) => record.ready === true,
      whenUnavailable: 'disable',
      run: (_record, { create }) => create(),
    },
    download: {
      id: ENTITY_ACTION_IDS.vehiclePurchaseContractDownload,
      kind: 'run',
      label: t('purchaseContract.download'),
      searchKeywords: 'ankaufvertrag herunterladen pdf purchase contract download',
      icon: Download,
      isAllowed: (access) => can(access, 'vehicle_purchase.read'),
      isEnabled: (record) => record.version !== undefined,
      run: ({ version }, { download }) => {
        if (version !== undefined) download(version)
      },
    },
  }
}
