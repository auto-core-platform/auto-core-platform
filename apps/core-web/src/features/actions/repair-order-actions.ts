import type { TFunction } from 'i18next'
import { FileSignature, FileText, ScanLine, ShieldAlert, Upload } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import type { PageControlRecord, RunContext } from './page-control-actions'

type Definition = EntityActionDefinition<PageControlRecord, RunContext>

function define(
  id: string,
  label: string,
  icon: Definition['icon'],
  permission: 'workshop.check_in.read' | 'workshop.check_in.complete',
  kind: Definition['kind'],
): Definition {
  return {
    id,
    kind,
    label,
    icon,
    isAllowed: (access) => can(access, permission),
    isEnabled: (record) => record.enabled,
    whenUnavailable: 'disable',
    run: (_record, { run }) => run(),
  }
}

/** The repair order the customer signs (AUT-4909); the rights are those of the check-in. */
export const createSignRepairOrderAction = (t: TFunction<'workshop'>) =>
  define(ENTITY_ACTION_IDS.workOrderSignRepairOrder, t('repairOrder.title'), FileSignature, 'workshop.check_in.complete', 'dialog')

export const createWaiveRepairOrderAction = (t: TFunction<'workshop'>) =>
  define(ENTITY_ACTION_IDS.workOrderWaiveRepairOrder, t('repairOrder.waiver.open'), ShieldAlert, 'workshop.check_in.complete', 'dialog')

export const createOpenRepairOrderPdfAction = (t: TFunction<'workshop'>) =>
  define(ENTITY_ACTION_IDS.workOrderOpenRepairOrderPdf, t('repairOrder.openPdf'), FileText, 'workshop.check_in.read', 'run')

export const createOpenRepairOrderScanAction = (t: TFunction<'workshop'>) =>
  define(ENTITY_ACTION_IDS.workOrderOpenRepairOrderScan, t('repairOrder.openScan'), ScanLine, 'workshop.check_in.read', 'run')

export const createUploadRepairOrderScanAction = (t: TFunction<'workshop'>) =>
  define(ENTITY_ACTION_IDS.workOrderUploadRepairOrderScan, t('repairOrder.scan.open'), Upload, 'workshop.check_in.complete', 'dialog')
