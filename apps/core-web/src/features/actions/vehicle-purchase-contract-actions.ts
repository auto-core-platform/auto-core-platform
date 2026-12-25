import type { TFunction } from 'i18next'
import { Download, FileText } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type PurchaseContractRecord = { id: string; version?: number; ready?: boolean }

export type PurchaseContractContext = {
  create: () => void
  download: (version: number) => void
}

type ContractAction = EntityActionDefinition<PurchaseContractRecord, PurchaseContractContext>

/** "Ankaufvertrag" of a vehicle purchase: print the current facts, and download a printed version (AUT-4509). */
export function createPurchaseContractActions(t: TFunction<'vehicleStock'>): { create: ContractAction; download: ContractAction } {
  return {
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
