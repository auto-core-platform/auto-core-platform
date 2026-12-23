import { LocationType } from '@prisma/client';

/** Stock here is not at the site's disposal: still on its way, or held as damaged (AUT-3543). */
export const OFF_SHELF_LOCATION_TYPES = [
  LocationType.in_transit,
  LocationType.blocked,
];

/** Stock that can be promised to nobody: the above plus what is already picked into a staging tote. */
export const NON_SELLABLE_LOCATION_TYPES = [
  LocationType.staging_tote,
  ...OFF_SHELF_LOCATION_TYPES,
];
