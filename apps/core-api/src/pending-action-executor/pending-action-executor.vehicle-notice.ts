import {
  applyVehicleNoticeCreate,
  previewVehicleNoticeCreate,
  type VehicleNoticeProposeDeps,
} from '../vehicle/vehicle-notice-propose.js';
import type {
  PendingActionExecutor,
  PendingActionType,
} from './pending-action-executor.types.js';
import { asRecord } from './pending-action-executor.util.js';

function noticeIdOf(result: unknown): string {
  const id = asRecord(result).id;
  return typeof id === 'string' ? id : '';
}

export function vehicleNoticeCreateExecutor(
  deps: VehicleNoticeProposeDeps,
  actionType: PendingActionType,
): PendingActionExecutor {
  return {
    actionType,
    buildPolicyContext: () => Promise.resolve({}),
    preview: (input) => previewVehicleNoticeCreate(deps, input),
    execute: (input) => applyVehicleNoticeCreate(deps, input),
    buildResultSummary: (result) => ({
      vehicle_notice_id: noticeIdOf(result),
      vehicle_id: asRecord(result).vehicle_id,
    }),
    buildLogMetadata: (result) => ({
      entityType: 'VehicleNotice',
      entityId: noticeIdOf(result),
      reversible: false,
    }),
  };
}
