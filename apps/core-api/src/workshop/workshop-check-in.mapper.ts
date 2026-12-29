import type { WorkshopCheckIn } from '@prisma/client';
import type { WorkshopCheckInResponseDto } from './dto/workshop-check-in.dto.js';

function recordedByName(row: WorkshopCheckIn): string | null {
  const snapshot = row.snapshot_json as {
    customer_absent?: { recorded_by_name?: string | null };
  } | null;
  return snapshot?.customer_absent?.recorded_by_name ?? null;
}

export function toWorkshopCheckInResponse(
  row: WorkshopCheckIn,
  signatureMediaId: string | null = null,
): WorkshopCheckInResponseDto {
  return {
    id: row.id,
    workshop_order_id: row.workshop_order_id,
    status: row.status,
    revision: row.revision,
    condition_json: row.condition_json as Record<string, unknown>,
    damage_markers_json: row.damage_markers_json as unknown[],
    items_left: row.items_left,
    key_count: row.key_count,
    key_tag: row.key_tag,
    warning_lights: row.warning_lights,
    odometer: row.odometer,
    fuel_level: row.fuel_level,
    odometer_unreadable: row.odometer_unreadable,
    fuel_level_unreadable: row.fuel_level_unreadable,
    inspection_id: row.inspection_id,
    content_sha256: row.content_sha256,
    completed_at: row.completed_at?.toISOString() ?? null,
    pdf_sha256: row.pdf_sha256,
    signed_by_name: row.signed_by_name,
    signed_at: row.signed_at?.toISOString() ?? null,
    // A signature uploaded by a failed attempt is not evidence of a record completed without the customer.
    signature_media_id: row.customer_absent_reason ? null : signatureMediaId,
    customer_absent_reason: row.customer_absent_reason,
    recorded_by_name: recordedByName(row),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}
