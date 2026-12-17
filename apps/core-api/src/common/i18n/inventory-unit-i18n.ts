import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLocalesRoot } from './locales-root.js';

let germanUnits: Record<string, string> | null = null;

/** Short unit labels of the shared German catalog table (`inventory.unit.short`), the same table the UI uses. */
function germanUnitLabels(): Record<string, string> {
  if (!germanUnits) {
    const file = resolve(
      resolveLocalesRoot(dirname(fileURLToPath(import.meta.url))),
      'de',
      'inventory.json',
    );
    const bundle = JSON.parse(readFileSync(file, 'utf8')) as {
      unit: { short: Record<string, string> };
    };
    germanUnits = bundle.unit.short;
  }
  return germanUnits;
}

/** Unit code (`pcs`, `l`, ...) as German display label; unknown codes stay as stored. */
export function germanUnitLabel(unit: string): string {
  return germanUnitLabels()[unit] ?? unit;
}
