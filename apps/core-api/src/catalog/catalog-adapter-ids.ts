export const SANDBOX_CATALOG_ADAPTER_IDS = {
  VEHICLE_IDENTITY: 'sandbox-vehicle-identity',
  OEM_BMW_PARTS: 'sandbox-oem-bmw-parts',
  OEM_BMW_LABOR: 'sandbox-oem-bmw-labor',
  OEM_MERCEDES_PARTS: 'sandbox-oem-mercedes-parts',
  OEM_MERCEDES_LABOR: 'sandbox-oem-mercedes-labor',
  OEM_STELLANTIS_PARTS: 'sandbox-oem-stellantis-parts',
  OEM_STELLANTIS_LABOR: 'sandbox-oem-stellantis-labor',
  AFTERMARKET_PARTS: 'sandbox-aftermarket-parts',
  AFTERMARKET_LABOR: 'sandbox-aftermarket-labor',
} as const;

export const SANDBOX_CATALOG_QUERY = {
  EMPTY: '__SANDBOX_EMPTY__',
  ERROR: '__SANDBOX_ERROR__',
} as const;

/** Allowed shape of an adapter id (DTO pattern); max length in the DTO. */
export const CATALOG_ADAPTER_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const CATALOG_ADAPTER_ID_MAX_LENGTH = 64;

/** Domain error code for an adapter id missing in the registry. */
export const CATALOG_ADAPTER_UNKNOWN = 'CATALOG_ADAPTER_UNKNOWN';

const KNOWN_CATALOG_ADAPTER_IDS: ReadonlySet<string> = new Set(
  Object.values(SANDBOX_CATALOG_ADAPTER_IDS),
);

export function isKnownCatalogAdapterId(
  adapterId: string | null | undefined,
): adapterId is string {
  return (
    typeof adapterId === 'string' && KNOWN_CATALOG_ADAPTER_IDS.has(adapterId)
  );
}

/** Output guard: only registry ids leave the API, anything else becomes null. */
export function knownCatalogAdapterIdOrNull(
  adapterId: string | null | undefined,
): string | null {
  return isKnownCatalogAdapterId(adapterId) ? adapterId : null;
}
