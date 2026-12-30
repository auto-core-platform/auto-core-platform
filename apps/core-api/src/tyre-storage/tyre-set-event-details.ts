import type { TyreSetEvent } from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** AUT-4176: who recorded an event and which places (rack · Fach) it left and reached. */

type EventDetails = {
  actorName: string | null;
  fromPlace: string | null;
  toPlace: string | null;
};

type Place = { locationId: string | null; binLabel: string | null };

type Scope = { tenantId: string; siteId: string };

const NOWHERE: Place = { locationId: null, binLabel: null };

/**
 * `bin_label` is the Fach reached by a placing event and the Fach left by the others, so which side it
 * belongs to depends on the event type. A MOVED keeps the Fach it left in `from_bin_label`.
 */
function eventPlaces(event: TyreSetEvent): { from: Place; to: Place } {
  const left = {
    locationId: event.from_location_id,
    binLabel: event.bin_label,
  };
  const reached = {
    locationId: event.to_location_id,
    binLabel: event.bin_label,
  };
  switch (event.event_type) {
    case 'MOVED':
      return {
        from: {
          locationId: event.from_location_id,
          binLabel: event.from_bin_label,
        },
        to: reached,
      };
    case 'CHECK_OUT':
    case 'DISPOSED':
      return { from: left, to: NOWHERE };
    case 'INSPECTED':
      // Outside a rack the copied Fach is the one the set left at check-out, not where it is.
      return { from: NOWHERE, to: event.from_location_id ? left : NOWHERE };
    case 'OWNER_CHANGED':
      return { from: NOWHERE, to: NOWHERE };
    default:
      return { from: NOWHERE, to: reached };
  }
}

function placeLabel(
  place: Place,
  codes: ReadonlyMap<string, string>,
): string | null {
  const code = place.locationId ? codes.get(place.locationId) : null;
  return [code, place.binLabel].filter(Boolean).join(' · ') || null;
}

/** Racks deleted since still name their place. */
async function loadRackCodes(
  prisma: Pick<PrismaService, 'storageLocation'>,
  { tenantId, siteId }: Scope,
  events: TyreSetEvent[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      events
        .flatMap((event) => [event.from_location_id, event.to_location_id])
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (ids.length === 0) return new Map();
  const locations = await prisma.storageLocation.findMany({
    where: { tenant_id: tenantId, site_id: siteId, id: { in: ids } },
    select: { id: true, code: true },
  });
  return new Map(locations.map((location) => [location.id, location.code]));
}

export async function loadTyreSetEventDetails(
  prisma: Pick<PrismaService, 'storageLocation' | 'tenantMember'>,
  scope: Scope,
  events: TyreSetEvent[],
): Promise<Map<string, EventDetails>> {
  const [codes, actors] = await Promise.all([
    loadRackCodes(prisma, scope, events),
    resolveAuditActors(
      prisma,
      scope.tenantId,
      events.map((event) => event.created_by_user_id),
    ),
  ]);
  return new Map(
    events.map((event) => {
      const { from, to } = eventPlaces(event);
      return [
        event.id,
        {
          actorName: actorLabel(actors.get(event.created_by_user_id ?? '')),
          fromPlace: placeLabel(from, codes),
          toPlace: placeLabel(to, codes),
        },
      ];
    }),
  );
}
