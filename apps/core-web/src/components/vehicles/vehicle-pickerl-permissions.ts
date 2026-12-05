import { canAll, type Access } from '@/access/access'

/**
 * Recording a Pickerl inspection is `vehicle.inspection_record.create`. DEMO holds that too, but never saw these
 * actions, so the delete permission (OWNER, ADMIN, SALES) keeps the visible set unchanged.
 */
export function canRecordVehicleInspection(access: Access | null | undefined): boolean {
  return canAll(access, ['vehicle.inspection_record.create', 'vehicle.inspection_record.delete'])
}
