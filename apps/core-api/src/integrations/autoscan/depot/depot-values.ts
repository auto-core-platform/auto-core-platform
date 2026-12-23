/**
 * Value lists the scanner offers in its pickers (ADR-0044 section 9). Static in this phase; a later phase takes
 * them from the tenant's tyre settings.
 */
export const DEPOT_VALUE_LISTS = {
  TireTypeValues: ['Summer', 'Winter', 'All season'],
  TireDamageValues: [
    'Cut',
    'Bulge',
    'Crack',
    'Puncture',
    'Uneven wear',
    'Foreign object',
  ],
  TireManufacturerValues: [
    'Barum',
    'Bridgestone',
    'Continental',
    'Dunlop',
    'Falken',
    'Goodyear',
    'Hankook',
    'Kumho',
    'Michelin',
    'Nokian',
    'Pirelli',
    'Semperit',
    'Toyo',
    'Uniroyal',
    'Vredestein',
    'Yokohama',
  ],
  TireSpeedIndexValues: [
    'L',
    'M',
    'N',
    'P',
    'Q',
    'R',
    'S',
    'T',
    'U',
    'H',
    'V',
    'W',
    'Y',
    'Z',
  ],
  RimTypeValues: ['Steel', 'Alloy'],
  TireReinforcementTypeValues: ['Standard', 'XL', 'RF'],
  RimManufacturerValues: [],
} as const satisfies Record<string, readonly string[]>;

export type RimTypeValue = 'NONE' | 'STEEL' | 'ALLOY';

const RIM_LABELS: Record<RimTypeValue, string> = {
  NONE: '',
  STEEL: 'Steel',
  ALLOY: 'Alloy',
};

export const rimTypeLabel = (rimType: RimTypeValue | null): string =>
  rimType ? RIM_LABELS[rimType] : '';

/** The set's rim type for a scanner value (case-insensitive), or null for an unknown one. */
export function rimTypeFromLabel(label: string): RimTypeValue | null {
  const wanted = label.trim().toUpperCase();
  return (
    (['STEEL', 'ALLOY', 'NONE'] as const).find((type) => type === wanted) ??
    null
  );
}
