export const CATALOG_ADAPTER_OPTIONS = {
  identity: [
    { value: 'sandbox-vehicle-identity' },
  ],
  partsAftermarket: [
    { value: 'sandbox-aftermarket-parts' },
  ],
  laborAftermarket: [
    { value: 'sandbox-aftermarket-labor' },
  ],
} as const

export const OEM_CONCERN_CODES = ['BMW', 'MERCEDES', 'STELLANTIS'] as const
export type OemConcernCode = (typeof OEM_CONCERN_CODES)[number]

export const OEM_CONCERN_LABELS: Record<OemConcernCode, string> = {
  BMW: 'BMW',
  MERCEDES: 'Mercedes-Benz',
  STELLANTIS: 'Stellantis',
}
