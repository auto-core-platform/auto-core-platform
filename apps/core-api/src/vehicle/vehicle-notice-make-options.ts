import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';

export type NoticeMakeSource = {
  make: string;
  makeBrand: { name: string } | null;
};

export type NoticeMakeOption = { key: string; label: string; count: number };

/**
 * Accent- and spelling-insensitive key: the make brand name wins over the
 * free-text make, so "VW" and "Volkswagen" share a brand key and "Škoda" and
 * "Skoda" share a text key.
 */
export function noticeMakeKey(source: NoticeMakeSource): string {
  return normalizeVehicleMakeAlias(source.makeBrand?.name ?? source.make);
}

/** Open-notice counts per make key, sorted by label. */
export function buildNoticeMakeOptions(
  sources: NoticeMakeSource[],
): NoticeMakeOption[] {
  const byKey = new Map<string, NoticeMakeOption>();
  for (const source of sources) {
    const key = noticeMakeKey(source);
    if (!key) continue;
    const existing = byKey.get(key);
    if (existing) existing.count += 1;
    else
      byKey.set(key, {
        key,
        label: source.makeBrand?.name ?? source.make.trim(),
        count: 1,
      });
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
}
