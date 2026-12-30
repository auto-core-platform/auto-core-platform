import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TyreSeason } from '@prisma/client';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import { resolveLocalesRoot } from '../common/i18n/locales-root.js';

type FeeLineTexts = {
  task: string;
  description: string;
  withPeriod: string;
  wheels: Record<TyreSeason, string>;
  period: { S: string; W: string };
};

const bundles = new Map<DisplayLanguage, FeeLineTexts>();

function feeLineTexts(language: DisplayLanguage): FeeLineTexts {
  let texts = bundles.get(language);
  if (!texts) {
    const root = resolveLocalesRoot(
      resolve(dirname(fileURLToPath(import.meta.url)), '../common/i18n'),
    );
    const inventory = JSON.parse(
      readFileSync(resolve(root, language, 'inventory.json'), 'utf8'),
    ) as { tyreStorage: { fee: { line: FeeLineTexts } } };
    texts = inventory.tyreStorage.fee.line;
    bundles.set(language, texts);
  }
  return texts;
}

/** "2026-W" reads "Winter 2026/27", "2027-S" reads "Sommer 2027". */
function periodLabel(texts: FeeLineTexts, period: string): string {
  const [year, key] = period.split('-') as [string, 'S' | 'W'];
  return texts.period[key]
    .replace('{{year}}', year)
    .replace('{{next}}', String(Number(year) + 1).slice(-2));
}

/** Task title and line text of a storage fee, in the language of the business. */
export function storageFeeTexts(params: {
  language: DisplayLanguage | null | undefined;
  /** Own position text from the settings. */
  customText: string | null;
  season: TyreSeason;
  period: string;
}): { taskTitle: string; description: string } {
  const texts = feeLineTexts(params.language ?? DEFAULT_DISPLAY_LANGUAGE);
  const text =
    params.customText ??
    texts.description.replace('{{wheels}}', texts.wheels[params.season]);
  return {
    taskTitle: texts.task,
    description: texts.withPeriod
      .replace('{{period}}', periodLabel(texts, params.period))
      // Last, and as a function: the own text is taken literally.
      .replace('{{text}}', () => text),
  };
}
