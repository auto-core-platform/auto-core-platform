import type { Prisma } from '@prisma/client';
import type { CheckInDamageMarkerDto } from './dto/workshop-check-in.dto.js';

/** Removes a deleted photo from every stored damage marker. */
export function detachPhotoFromDamageMarkers(
  markers: Prisma.JsonValue,
  mediaId: string,
): Prisma.InputJsonValue {
  if (!Array.isArray(markers)) {
    return [];
  }
  return markers.map((marker) => {
    const entry = marker as { media_ids?: unknown };
    return Array.isArray(entry.media_ids)
      ? { ...entry, media_ids: entry.media_ids.filter((id) => id !== mediaId) }
      : entry;
  }) as Prisma.InputJsonValue;
}

export function serializeCheckInDamageMarkers(
  markers: CheckInDamageMarkerDto[],
): Array<{
  id: string;
  zone_id: string;
  type: string;
  note: string;
  media_ids: string[];
}> {
  return markers.map((marker) => ({
    id: marker.id,
    zone_id: marker.zone_id,
    type: marker.type,
    note: marker.note,
    media_ids: marker.media_ids,
  }));
}
