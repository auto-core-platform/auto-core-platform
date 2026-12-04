import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TyreSeason } from '@prisma/client';
import type { DisplayLanguage } from '../common/i18n/display-language.js';
import { resolveLocalesRoot } from '../common/i18n/locales-root.js';

const bundles = new Map<DisplayLanguage, Record<TyreSeason, string>>();

/** Season label from the shared enums bundle, as the tyre badges render it. */
export function tyreSeasonLabel(
  locale: DisplayLanguage,
  season: TyreSeason,
): string {
  let labels = bundles.get(locale);
  if (!labels) {
    const root = resolveLocalesRoot(
      resolve(dirname(fileURLToPath(import.meta.url)), '../common/i18n'),
    );
    const enums = JSON.parse(
      readFileSync(resolve(root, locale, 'enums.json'), 'utf8'),
    ) as { status: Record<TyreSeason, string> };
    labels = {
      WINTER: enums.status.WINTER,
      SUMMER: enums.status.SUMMER,
      ALL_SEASON: enums.status.ALL_SEASON,
    };
    bundles.set(locale, labels);
  }
  return labels[season];
}
